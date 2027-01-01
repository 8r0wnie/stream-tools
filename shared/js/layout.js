// Stream Tools layout: where each on-screen element sits and how big it is.
//
// The layout is kept in OBS itself (obs-websocket persistent data), so every dock and overlay on the
// PC shares it and it survives reinstalls. Each box is in fractions of the canvas (0..1).
// Overlays call StreamTools.Layout.attach(); docks open the drag-and-resize editor with
// StreamTools.Layout.openEditor(). Elements without a saved box keep their old preset position.
(function () {
  "use strict";
  const ST = (window.StreamTools = window.StreamTools || {});
  const SOURCE = "stream-tools-layout";
  const SLOT = "stream-tools-layout";
  const REALM = "OBS_WEB_SOCKET_DATA_REALM_GLOBAL";

  // w/h: the element's largest size at 100%, in pixels of a 1920x1080 canvas. def: its default box corner.
  const ELEMENTS = [
    { id: "chat", label: "Chat highlight", w: 1200, h: 330, color: "#1e88e5", def: [56, 694] },
    { id: "baldcoin-board", label: "BaldCoin leaderboard", w: 560, h: 460, color: "#f5b400", def: [1304, 48] },
    { id: "baldcoin-alerts", label: "BaldCoin alerts", w: 1000, h: 230, color: "#ff7a1a", def: [460, 84] },
    { id: "discord-post", label: "Discord post", w: 1805, h: 994, color: "#5865f2", def: [58, 43] },
    { id: "discord-join", label: "Discord join alert", w: 1000, h: 170, color: "#b05cf6", def: [460, 455] },
  ];
  const byId = Object.fromEntries(ELEMENTS.map((e) => [e.id, e]));

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const pct = (v) => (v * 100).toFixed(3) + "%";

  function validBox(b) {
    return b && [b.x, b.y, b.w, b.h].every((n) => typeof n === "number" && isFinite(n)) && b.w > 0.01 && b.h > 0.01;
  }
  function fitBox(b) {
    const w = clamp(b.w, 0.02, 1);
    const h = clamp(b.h, 0.02, 1);
    return { x: clamp(b.x, 0, 1 - w), y: clamp(b.y, 0, 1 - h), w, h };
  }
  function defaultBox(def) {
    return fitBox({ x: def.def[0] / 1920, y: def.def[1] / 1080, w: def.w / 1920, h: def.h / 1080 });
  }
  // The box an element's old position setting (top-left, center, ...) puts it in.
  function presetBox(def, p) {
    const s = p.scale || 1;
    const w = (def.w * s) / 1920;
    const h = (def.h * s) / 1080;
    const px = (p.pad ? p.pad[0] : 56) / 1920;
    const py = (p.pad ? p.pad[1] : 56) / 1080;
    const pos = p.pos || "";
    const x = /left/.test(pos) ? px : /right/.test(pos) ? 1 - px - w : (1 - w) / 2;
    const y = /top/.test(pos) ? py : /bottom/.test(pos) ? 1 - py - h : (1 - h) / 2;
    return fitBox({ x, y, w, h });
  }
  // The element hugs whichever side of its box is nearer the screen edge (centered if about equal).
  function side(a, b) {
    return Math.abs(a - b) < 0.02 ? "center" : a < b ? "flex-start" : "flex-end";
  }

  const Layout = (ST.Layout = { ELEMENTS, SOURCE });

  // ---- overlays --------------------------------------------------------------
  // opts: { id, obs: {host,port,password}, preset: () => ({pos, pad:[x,y], scale}), units: "px"|"vh",
  //         apply(state) }  state = null (use the old preset) or { box, zoom, h, v } (h/v: flex alignment).
  Layout.attach = function (opts) {
    const def = byId[opts.id];
    if (!def || !ST.ObsBridge || !opts.obs) return;
    let layout = null;
    let outline = null;
    let outlineTimer = 0;

    const saved = () => {
      const b = layout && layout.items && layout.items[opts.id];
      return validBox(b) ? fitBox(b) : null;
    };
    const preset = () => presetBox(def, (opts.preset && opts.preset()) || {});
    const current = () => saved() || preset();

    function render() {
      const box = saved();
      if (!box) opts.apply(null);
      else {
        const W = window.innerWidth || 1920;
        const H = window.innerHeight || 1080;
        const unit = opts.units === "vh" ? H / 1080 : 1;
        const zoom = Math.min((box.w * W) / (def.w * unit), (box.h * H) / (def.h * unit));
        opts.apply({ box, zoom: +zoom.toFixed(4), h: side(box.x, 1 - box.x - box.w), v: side(box.y, 1 - box.y - box.h) });
      }
      if (outline) placeOutline();
    }

    // While the editor is open (and asks for it), a labelled box shows where this element goes.
    function placeOutline() {
      const b = current();
      Object.assign(outline.style, { left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) });
    }
    function showOutline(on) {
      clearTimeout(outlineTimer);
      if (!on) {
        if (outline) outline.remove();
        outline = null;
        return;
      }
      if (!outline) {
        outline = document.createElement("div");
        outline.style.cssText =
          "position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;display:flex;align-items:flex-start;justify-content:flex-start;padding:0.6vh 1vh;" +
          `border:0.35vh dashed ${def.color};background:${def.color}33;color:#fff;font:800 2.6vh 'Segoe UI',sans-serif;` +
          "text-shadow:0 0.2vh 0.6vh #000;border-radius:1vh;text-align:center;";
        outline.textContent = def.label;
        document.body.appendChild(outline);
        placeOutline();
      }
      outlineTimer = setTimeout(() => showOutline(false), 6000); // the editor keeps renewing it
    }

    const obs = new ST.ObsBridge({
      host: opts.obs.host,
      port: opts.obs.port,
      password: opts.obs.password,
      eventSource: SOURCE,
      onStatus(state) {
        if (state !== "connected") return;
        obs
          .request("GetPersistentData", { realm: REALM, slotName: SLOT })
          .then((r) => {
            layout = r.slotValue || null;
            render();
          })
          .catch((e) => console.warn("[stream-tools] layout:", e.message));
      },
      onEvent(d) {
        if (d.type === "layout") {
          layout = d.layout || null;
          render();
        } else if (d.type === "move" && d.id === opts.id) {
          layout = layout || { items: {} };
          layout.items = Object.assign({}, layout.items, { [opts.id]: d.box });
          render();
        } else if (d.type === "hello") {
          obs.broadcast({ type: "here", id: opts.id, box: current(), preset: preset() });
        } else if (d.type === "outline") {
          showOutline(!!d.on);
        }
      },
    });
    obs.connect();
    window.addEventListener("resize", render);
  };

  // Common case: a full-screen flex ".stage" that lines the element up, and the element to zoom.
  // fallbackZoom: the old config scale, used when there's no saved box.
  Layout.placeStage = function (stage, target, state, fallbackZoom) {
    const s = stage.style;
    if (!state) {
      for (const k of ["inset", "left", "top", "width", "height", "padding", "alignItems", "justifyContent"]) s[k] = "";
      target.style.zoom = fallbackZoom && fallbackZoom !== 1 ? fallbackZoom : "";
      return;
    }
    const b = state.box;
    Object.assign(s, { inset: "auto", left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h), padding: "0", justifyContent: state.h, alignItems: state.v });
    target.style.zoom = state.zoom;
  };

  // ---- editor (docks) --------------------------------------------------------
  const CSS = `
.stl-panel { position: fixed; inset: 0; z-index: 9000; display: flex; flex-direction: column; gap: 8px; padding: 10px; overflow: auto;
  background: #15161b; color: #e6e6ec; font: 13px/1.45 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
.stl-panel * { box-sizing: border-box; }
.stl-top { display: flex; align-items: center; gap: 8px; }
.stl-top strong { font-size: 15px; }
.stl-top .stl-sp { flex: 1; }
.stl-panel button { font: inherit; color: inherit; border: 1px solid #3a3b46; background: #2a2b34; border-radius: 6px; padding: 5px 12px; cursor: pointer; white-space: nowrap; }
.stl-panel button:hover:not(:disabled) { border-color: #8d8e9b; }
.stl-panel button:disabled { opacity: .4; cursor: default; }
.stl-panel button.stl-primary { background: #3ecf8e; border-color: #3ecf8e; color: #0d2a1c; font-weight: 700; }
.stl-panel button.stl-armed { background: #ff5d6c; border-color: #ff5d6c; color: #fff; }
.stl-stage { position: relative; width: 100%; flex: 0 0 auto; border-radius: 6px; overflow: hidden; touch-action: none; user-select: none;
  background: #000 center / 100% 100% no-repeat; outline: 1px solid #3a3b46; }
.stl-stage.stl-noshot { background-image: repeating-conic-gradient(#24252c 0 25%, #1c1d23 0 50%); background-size: 24px 24px; }
.stl-box { position: absolute; border: 2px solid var(--c); background: color-mix(in srgb, var(--c) 28%, transparent); border-radius: 3px; cursor: move;
  display: flex; align-items: center; justify-content: center; text-align: center; }
.stl-box span { max-width: 100%; max-height: 100%; overflow: hidden; font-size: 11px; font-weight: 700; line-height: 1.1; padding: 1px 3px; color: #fff; text-shadow: 0 1px 2px #000, 0 0 4px #000; pointer-events: none; }
.stl-box.stl-sel { box-shadow: 0 0 0 2px #fff, 0 0 12px var(--c); }
.stl-h { position: absolute; width: 14px; height: 14px; background: #fff; border: 2px solid var(--c); border-radius: 50%; display: none; z-index: 1; }
.stl-sel .stl-h { display: block; }
.stl-h[data-c="nw"] { left: -7px; top: -7px; cursor: nwse-resize; }
.stl-h[data-c="ne"] { right: -7px; top: -7px; cursor: nesw-resize; }
.stl-h[data-c="sw"] { left: -7px; bottom: -7px; cursor: nesw-resize; }
.stl-h[data-c="se"] { right: -7px; bottom: -7px; cursor: nwse-resize; }
.stl-guide { position: absolute; background: #ff3df0; pointer-events: none; z-index: 4; }
.stl-hint { color: #8d8e9b; font-size: 12px; }
.stl-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.stl-chips button { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; }
.stl-chips button i { width: 10px; height: 10px; border-radius: 50%; background: var(--c); }
.stl-chips button.stl-on { border-color: #fff; background: #34353f; }
.stl-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.stl-row input[type=range] { flex: 1; min-width: 120px; accent-color: #3ecf8e; }
.stl-row label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.stl-status { color: #8d8e9b; font-size: 12px; min-height: 1.4em; }
.stl-status.stl-bad { color: #ff5d6c; }`;

  let openPanel = null;

  // obsConfig: { host, port, password } from the dock's config.js.
  Layout.openEditor = function (obsConfig) {
    if (openPanel) return;
    if (!document.getElementById("stl-css")) {
      const st = document.createElement("style");
      st.id = "stl-css";
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };

    const panel = el("div", "stl-panel");
    const top = el("div", "stl-top");
    const done = el("button", "stl-primary", "Done");
    top.append(el("strong", "", "On-screen layout"), el("span", "stl-sp"), done);
    const stage = el("div", "stl-stage stl-noshot");
    const hint = el("div", "stl-hint", "Drag a box to move it. Drag a corner (or use the mouse wheel) to resize. Hold Alt to stop snapping.");
    const chips = el("div", "stl-chips");
    const sizeRow = el("div", "stl-row");
    const sizeLabel = el("span", "", "Size");
    const size = el("input");
    size.type = "range";
    size.min = "15";
    size.max = "200";
    size.step = "1";
    const sizeVal = el("span", "", "");
    sizeVal.style.minWidth = "3.5em";
    const reset = el("button", "", "Reset");
    reset.title = "Put this element back where it was before you moved it";
    sizeRow.append(sizeLabel, size, sizeVal, reset);
    const optRow = el("div", "stl-row");
    const outlineLbl = el("label");
    const outlineBox = el("input");
    outlineBox.type = "checkbox";
    outlineLbl.append(outlineBox, document.createTextNode("Show the boxes in OBS too"));
    outlineLbl.title = "Draws each box on the overlays themselves while this is open. Viewers can see them if you're live.";
    const resetAll = el("button", "", "Reset all");
    optRow.append(outlineLbl, el("span", "stl-sp"), resetAll);
    optRow.lastChild.style.flex = "0";
    const status = el("div", "stl-status", "Connecting to OBS…");
    const note = el("div", "stl-hint",
      "Boxes show the biggest each element gets; shorter messages take less room. " +
      "The overlays need to fill the whole screen in OBS, as they do when added from the docks.");
    panel.append(top, stage, hint, chips, sizeRow, optRow, status, note);
    document.body.appendChild(panel);
    openPanel = panel;

    let canvas = { w: 1920, h: 1080 };
    let layout = { items: {} };
    const found = new Map(); // id -> { preset }
    let shown = []; // element defs in the editor
    let selected = null;
    const boxEls = new Map();
    let shotTimer = 0;
    let outlineTimer = 0;
    let saveTimer = 0;
    let closed = false;

    function setStatus(text, bad) {
      status.textContent = text;
      status.classList.toggle("stl-bad", !!bad);
    }
    const ratio = () => canvas.w / canvas.h;
    function sizeStage() {
      stage.style.height = stage.clientWidth / ratio() + "px";
    }

    // Aspect ratio of an element's box, as a height fraction per width fraction of this canvas.
    const aspect = (def) => (def.h / def.w) * ratio();
    const fallback = (id) => (found.get(id) && found.get(id).preset) || defaultBox(byId[id]);
    const boxOf = (id) => {
      const b = layout.items && layout.items[id];
      return validBox(b) ? fitBox(b) : fallback(id);
    };
    // 100% = the element's full size on a 1920-wide canvas.
    const percentOf = (id) => Math.round((boxOf(id).w * 1920 * 100) / byId[id].w);

    function draw() {
      for (const def of shown) {
        const b = boxOf(def.id);
        const e = boxEls.get(def.id);
        Object.assign(e.style, { left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h), zIndex: String(1000 - Math.round(b.w * b.h * 900)) });
        e.classList.toggle("stl-sel", selected === def.id);
      }
      for (const c of chips.children) c.classList.toggle("stl-on", c.dataset.id === selected);
      const on = !!selected;
      size.disabled = reset.disabled = !on;
      sizeLabel.textContent = on ? byId[selected].label + " size" : "Pick a box to resize it";
      if (on) {
        size.value = String(clamp(percentOf(selected), 15, 200));
        sizeVal.textContent = percentOf(selected) + "%";
        reset.disabled = !(layout.items && layout.items[selected]);
      } else sizeVal.textContent = "";
    }

    function build() {
      stage.querySelectorAll(".stl-box").forEach((n) => n.remove());
      chips.textContent = "";
      boxEls.clear();
      for (const def of shown) {
        const e = el("div", "stl-box");
        e.dataset.id = def.id;
        e.style.setProperty("--c", def.color);
        e.appendChild(el("span", "", def.label));
        for (const c of ["nw", "ne", "sw", "se"]) {
          const h = el("div", "stl-h");
          h.dataset.c = c;
          e.appendChild(h);
        }
        stage.appendChild(e);
        boxEls.set(def.id, e);
        const chip = el("button");
        chip.type = "button";
        chip.dataset.id = def.id;
        chip.style.setProperty("--c", def.color);
        chip.append(el("i"), document.createTextNode(def.label));
        chip.addEventListener("click", () => {
          selected = def.id;
          draw();
        });
        chips.appendChild(chip);
      }
      if (!shown.some((d) => d.id === selected)) selected = shown.length ? shown[0].id : null;
      draw();
    }

    // ---- OBS ----
    const obs = new ST.ObsBridge({
      host: obsConfig && obsConfig.host,
      port: obsConfig && obsConfig.port,
      password: obsConfig && obsConfig.password,
      eventSource: SOURCE,
      onStatus(state, detail) {
        if (closed) return;
        if (state === "connected") start();
        else if (state === "error" || state === "disconnected") setStatus("Can't reach OBS: " + detail + " The layout is saved in OBS, so it's needed here.", true);
      },
      onEvent(d) {
        if (d.type === "here" && byId[d.id]) found.set(d.id, { preset: validBox(d.preset) ? fitBox(d.preset) : null });
        if (d.type === "layout" && d.from !== myId) {
          layout = d.layout || { items: {} };
          draw();
        }
      },
    });
    const myId = Math.random().toString(36).slice(2);

    async function start() {
      setStatus("Looking for your overlays…");
      try {
        const v = await obs.request("GetVideoSettings");
        if (v.baseWidth && v.baseHeight) canvas = { w: v.baseWidth, h: v.baseHeight };
      } catch (_) { /* keep 16:9 */ }
      sizeStage();
      try {
        const r = await obs.request("GetPersistentData", { realm: REALM, slotName: SLOT });
        layout = r.slotValue && typeof r.slotValue === "object" ? r.slotValue : { items: {} };
        if (!layout.items) layout.items = {};
      } catch (_) { /* start empty */ }
      found.clear();
      obs.broadcast({ type: "hello" });
      await new Promise((r) => setTimeout(r, 900));
      if (closed) return;
      shown = ELEMENTS.filter((d) => found.has(d.id));
      if (shown.length) setStatus(`Found ${shown.length} overlay${shown.length === 1 ? "" : "s"} running in OBS. Changes save by themselves.`);
      else {
        shown = ELEMENTS.slice();
        setStatus("No Stream Tools overlays answered (add them to a scene from each dock). Showing every element anyway.");
      }
      build();
      // Boxes in OBS: on by default unless you're live or recording.
      try {
        const [s, r] = await Promise.all([obs.request("GetStreamStatus"), obs.request("GetRecordStatus")]);
        outlineBox.checked = !(s.outputActive || r.outputActive);
      } catch (_) {
        outlineBox.checked = false;
      }
      pingOutline();
      shot();
    }

    // A fresh picture of what's on screen behind the boxes, every couple of seconds.
    async function shot() {
      clearTimeout(shotTimer);
      if (closed) return;
      try {
        const sc = await obs.request("GetCurrentProgramScene");
        const name = sc.currentProgramSceneName || sc.sceneName;
        const width = Math.min(960, Math.max(320, Math.round(stage.clientWidth * (window.devicePixelRatio || 1))));
        const img = await obs.request("GetSourceScreenshot", { sourceName: name, imageFormat: "jpg", imageWidth: width, imageCompressionQuality: 70 });
        if (img.imageData && !closed) {
          stage.style.backgroundImage = `url("${img.imageData}")`;
          stage.classList.remove("stl-noshot");
        }
      } catch (_) { /* keep the last one */ }
      shotTimer = setTimeout(shot, 2000);
    }

    function pingOutline() {
      clearTimeout(outlineTimer);
      if (closed) return;
      obs.broadcast({ type: "outline", on: outlineBox.checked });
      if (outlineBox.checked) outlineTimer = setTimeout(pingOutline, 2500);
    }
    outlineBox.addEventListener("change", pingOutline);

    function save() {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(async () => {
        try {
          await obs.request("SetPersistentData", { realm: REALM, slotName: SLOT, slotValue: layout });
          obs.broadcast({ type: "layout", layout, from: myId });
          setStatus("Saved.");
        } catch (e) {
          setStatus("Couldn't save the layout: " + e.message, true);
        }
      }, 250);
    }

    let lastMove = 0;
    function setBox(id, b, final) {
      layout.items = Object.assign({}, layout.items, { [id]: fitBox(b) });
      draw();
      const now = Date.now();
      if (final || now - lastMove > 40) {
        lastMove = now;
        obs.broadcast({ type: "move", id, box: layout.items[id] });
      }
      if (final) save();
    }

    // ---- dragging ----
    const MX = 56 / 1920;
    const MY = 48 / 1080;
    let drag = null;
    let guides = [];

    function clearGuides() {
      guides.forEach((g) => g.remove());
      guides = [];
    }
    function guide(vertical, at) {
      const g = el("div", "stl-guide");
      Object.assign(g.style, vertical ? { left: pct(at), top: "0", bottom: "0", width: "1px" } : { top: pct(at), left: "0", right: "0", height: "1px" });
      stage.appendChild(g);
      guides.push(g);
    }
    // Moves `start` so one of its edges/centre lands on a target line, if close. Returns [value, line].
    function snap(start, len, targets, tol) {
      let best = null;
      for (const t of targets) {
        for (const off of [0, len / 2, len]) {
          const d = Math.abs(start + off - t);
          if (d < tol && (!best || d < best.d)) best = { d, v: t - off, line: t };
        }
      }
      return best ? [best.v, best.line] : [start, null];
    }

    stage.addEventListener("pointerdown", (ev) => {
      const boxEl = ev.target.closest(".stl-box");
      if (!boxEl) return;
      ev.preventDefault();
      const id = boxEl.dataset.id;
      selected = id;
      const r = stage.getBoundingClientRect();
      const handle = ev.target.classList.contains("stl-h") ? ev.target.dataset.c : null;
      drag = { id, handle, r, sx: ev.clientX, sy: ev.clientY, b0: boxOf(id), moved: false };
      stage.setPointerCapture(ev.pointerId);
      draw();
    });

    stage.addEventListener("pointermove", (ev) => {
      if (!drag) return;
      const { r, b0, id } = drag;
      const dx = (ev.clientX - drag.sx) / r.width;
      const dy = (ev.clientY - drag.sy) / r.height;
      if (!drag.moved && Math.abs(ev.clientX - drag.sx) + Math.abs(ev.clientY - drag.sy) < 3) return;
      drag.moved = true;
      clearGuides();
      const snapOn = !ev.altKey;
      if (!drag.handle) {
        let x = clamp(b0.x + dx, 0, 1 - b0.w);
        let y = clamp(b0.y + dy, 0, 1 - b0.h);
        if (snapOn) {
          let line;
          [x, line] = snap(x, b0.w, [0, MX, 0.5, 1 - MX, 1], 8 / r.width);
          if (line != null) guide(true, line);
          [y, line] = snap(y, b0.h, [0, MY, 0.5, 1 - MY, 1], 8 / r.height);
          if (line != null) guide(false, line);
        }
        setBox(id, { x, y, w: b0.w, h: b0.h });
      } else {
        // Corner resize: the opposite corner stays put, the shape stays the same.
        const c = drag.handle;
        const ax = c.includes("w") ? b0.x + b0.w : b0.x;
        const ay = c.includes("n") ? b0.y + b0.h : b0.y;
        const px = (ev.clientX - r.left) / r.width;
        const py = (ev.clientY - r.top) / r.height;
        const k = aspect(byId[id]);
        let w = Math.max(Math.abs(px - ax), Math.abs(py - ay) / k);
        const maxW = Math.min(c.includes("w") ? ax : 1 - ax, (c.includes("n") ? ay : 1 - ay) / k);
        w = clamp(w, 0.04, maxW);
        const h = w * k;
        setBox(id, { x: c.includes("w") ? ax - w : ax, y: c.includes("n") ? ay - h : ay, w, h });
      }
    });

    function endDrag() {
      if (!drag) return;
      const d = drag;
      drag = null;
      clearGuides();
      if (d.moved) setBox(d.id, boxOf(d.id), true);
    }
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);

    // Resize around the centre (slider, wheel).
    function resizeTo(id, w) {
      const b = boxOf(id);
      const k = aspect(byId[id]);
      w = clamp(w, 0.04, Math.min(1, 1 / k));
      const h = w * k;
      setBox(id, { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h }, true);
    }
    size.addEventListener("input", () => {
      if (selected) resizeTo(selected, (Number(size.value) / 100) * (byId[selected].w / 1920));
    });
    stage.addEventListener(
      "wheel",
      (ev) => {
        const boxEl = ev.target.closest(".stl-box");
        if (!boxEl) return;
        ev.preventDefault();
        selected = boxEl.dataset.id;
        resizeTo(selected, boxOf(selected).w * (ev.deltaY < 0 ? 1.05 : 1 / 1.05));
      },
      { passive: false }
    );

    // Arrow keys nudge the picked box (Shift = further).
    function onKey(ev) {
      if (!selected || !ev.key.startsWith("Arrow")) return;
      if (/INPUT|SELECT|TEXTAREA/.test((document.activeElement || {}).tagName || "")) return;
      ev.preventDefault();
      const step = ev.shiftKey ? 20 : 2;
      const b = boxOf(selected);
      const dx = ev.key === "ArrowLeft" ? -step : ev.key === "ArrowRight" ? step : 0;
      const dy = ev.key === "ArrowUp" ? -step : ev.key === "ArrowDown" ? step : 0;
      setBox(selected, { x: b.x + dx / canvas.w, y: b.y + dy / canvas.h, w: b.w, h: b.h }, true);
    }
    document.addEventListener("keydown", onKey);

    reset.addEventListener("click", () => {
      if (!selected || !layout.items) return;
      const items = Object.assign({}, layout.items);
      delete items[selected];
      layout.items = items;
      draw();
      save();
    });
    let armTimer = 0;
    resetAll.addEventListener("click", () => {
      if (!resetAll.classList.contains("stl-armed")) {
        resetAll.classList.add("stl-armed");
        resetAll.textContent = "Click again to reset all";
        armTimer = setTimeout(() => {
          resetAll.classList.remove("stl-armed");
          resetAll.textContent = "Reset all";
        }, 3000);
        return;
      }
      clearTimeout(armTimer);
      resetAll.classList.remove("stl-armed");
      resetAll.textContent = "Reset all";
      layout.items = {};
      draw();
      save();
    });

    const onResize = () => sizeStage();
    window.addEventListener("resize", onResize);

    done.addEventListener("click", () => {
      closed = true;
      clearTimeout(shotTimer);
      clearTimeout(outlineTimer);
      if (obs.ready) obs.broadcast({ type: "outline", on: false });
      // Let a pending save and the last broadcast go out before closing the connection.
      setTimeout(() => {
        clearTimeout(obs.retryTimer);
        if (obs.ws) {
          obs.ws.onclose = null;
          obs.ws.close();
        }
      }, 800);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      panel.remove();
      openPanel = null;
    });

    sizeStage();
    obs.connect();
  };
})();
