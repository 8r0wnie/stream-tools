// BaldCoin dock: Shop, Levels and Christmas tabs. Everything that connects BaldCoin to the
// Streamer.bot actions and commands on this PC is set up here.
(function () {
  "use strict";
  const SR = window.StreamRewards;
  const D = window.BaldCoinDock;
  const { sb, toast } = D;
  const $ = (id) => document.getElementById(id);
  const copy = (o) => JSON.parse(JSON.stringify(o));

  const el = (tag, props, ...children) => {
    const e = Object.assign(document.createElement(tag), props || {});
    e.append(...children.filter((c) => c !== null && c !== undefined && c !== ""));
    return e;
  };
  const button = (text, onclick, className) => el("button", { type: "button", textContent: text, onclick, className: className || "" });

  let catalog = { actions: [], commands: [] };
  let settings = null;
  let items = []; // the shop as edited here, before saving
  let dirty = false;
  const openItems = new Set();

  async function refresh() {
    [settings, catalog] = await Promise.all([sb.call("getSettings", {}, "settings", 20000), sb.call("catalog", {}, "catalog", 20000)]);
  }
  const actionOf = (id) => catalog.actions.find((a) => a.id === id);

  // ---- BaldCoin's own commands ----------------------------------------------
  const words = (k) => settings[k].split(" ").filter(Boolean);
  const main = (k) => words(k)[0] || "";
  const ownWords = () => Object.keys(settings).filter((k) => k.startsWith("Cmd")).flatMap(words).map((w) => w.slice(1));

  // Streamer.bot commands that share a word with one of them: the user decides who answers.
  async function checkOwn() {
    try {
      await refresh();
    } catch (_) {
      return; // the dock already says what's wrong
    }
    renderOwn();
  }
  function renderOwn() {
    const mine = ownWords();
    const shared = catalog.commands.filter((c) => c.words.some((w) => mine.includes(w)));
    const decide = (change) => async () => {
      try {
        await D.save((s) => { change(s); return s; });
        await checkOwn();
      } catch (e) {
        toast(e.message);
      }
    };
    const runs = (c) => {
      const a = catalog.actions.find((x) => x.commands.includes(c.id));
      return a ? `"${a.name}"` : "something else";
    };
    const said = (c) => c.words.filter((w) => mine.includes(w)).map((w) => "!" + w).join(", ");

    const box = $("own-clash");
    box.replaceChildren(...shared.filter((c) => c.enabled && !settings.OwnClashOk.includes(c.id)).map((c) => el("div", { className: "warn" },
      el("p", { textContent: `${said(c)} also runs ${runs(c)} in Streamer.bot, so right now both will happen.` }),
      button("Only BaldCoin answers", decide((s) => s.OwnTakeOver.push(c.id)), "primary"),
      button("Both is fine", decide((s) => s.OwnClashOk.push(c.id))))));
    const done = $("own-taken");
    done.replaceChildren(...shared.filter((c) => settings.OwnTakeOver.includes(c.id) || settings.OwnClashOk.includes(c.id)).map((c) => {
      const only = settings.OwnTakeOver.includes(c.id);
      return el("p", { className: "muted small" }, `${said(c)}: ${only ? `only BaldCoin answers. ${runs(c)} is switched off for ${c.words.map((w) => "!" + w).join(", ")}.` : `also runs ${runs(c)}.`} `,
        button("Change", decide((s) => { s.OwnTakeOver = s.OwnTakeOver.filter((x) => x !== c.id); s.OwnClashOk = s.OwnClashOk.filter((x) => x !== c.id); })));
    }));
  }

  // ---- Streamer.bot commands that use a word ---------------------------------
  const commandsFor = (word) => catalog.commands.filter((c) => c.words.includes(word));
  // Still answered by Streamer.bot itself, and not yet decided on here.
  const clashes = (item) => (item.Enabled && item.Direct ? commandsFor(item.Word).filter((c) => c.enabled && !item.TakeOver.includes(c.id)) : []);
  const spell = (c) => c.words.map((w) => "!" + w).join(", ") + (c.groups ? ` (${c.groups.toLowerCase()} only)` : " (free for everyone)");

  function takeOver(item) {
    item.TakeOver = [...new Set([...item.TakeOver, ...commandsFor(item.Word).map((c) => c.id)])];
  }
  function useBuy(item) {
    item.Direct = false;
    item.TakeOver = [];
  }

  // ---- Shop tab ----------------------------------------------------------------
  function changed() {
    dirty = true;
    renderShop();
  }

  function field(label, input) {
    return el("label", {}, label, input);
  }
  function number(item, key, min) {
    return el("input", { type: "number", min: String(min), value: item[key], onchange() { item[key] = Math.max(min, Math.round(+this.value || 0)); changed(); } });
  }

  function itemCard(item) {
    const action = actionOf(item.ActionId);
    const clash = clashes(item);
    const replaced = item.Direct ? catalog.commands.filter((c) => item.TakeOver.includes(c.id)) : [];
    const expanded = openItems.has(item.Id) || clash.length > 0;
    const li = el("li", { className: "item" + (item.Enabled ? "" : " off") + (clash.length ? " clash" : "") });

    const head = el("div", { className: "item-head", title: "Click to edit" },
      el("input", { type: "checkbox", checked: item.Enabled, title: "In the shop", onclick(e) { e.stopPropagation(); item.Enabled = this.checked; changed(); } }),
      el("div", { className: "item-name" }, el("b", { textContent: item.Name }), el("small", { textContent: item.Direct ? "!" + item.Word : `${main("CmdBuy")} ${item.Word}` })),
      item.MinLevel > 1 ? el("span", { className: "lock", textContent: "Lv " + item.MinLevel }) : null,
      el("span", { className: "price", textContent: SR.fmt(item.Price) }));
    head.addEventListener("click", () => {
      if (openItems.has(item.Id)) openItems.delete(item.Id);
      else openItems.add(item.Id);
      renderShop();
    });
    li.appendChild(head);

    if (!action || !action.enabled)
      li.append(el("p", { className: "warn", textContent: action ? `"${action.name}" is switched off in Streamer.bot, so nobody can buy this.` : "Its Streamer.bot action is gone. Remove this item and add it again." }));
    if (clash.length) {
      li.append(el("div", { className: "warn" },
        el("p", { textContent: `Streamer.bot already answers ${clash.map(spell).join(" and ")}. What should happen?` }),
        button("BaldCoin takes it over", () => { takeOver(item); changed(); }, "primary"),
        button(`Use ${main("CmdBuy")} ${item.Word} instead`, () => { useBuy(item); changed(); })));
    } else if (replaced.length) {
      li.append(el("p", { className: "muted small", textContent: `Replaces Streamer.bot's ${replaced.map((c) => c.words.map((w) => "!" + w).join(", ")).join(" and ")}. Remove this item to get it back.` }));
    }
    if (!expanded) return li;

    const how = el("select", { onchange() { if (this.value === "buy") useBuy(item); else item.Direct = true; changed(); } },
      new Option("!" + item.Word, "direct", false, item.Direct), new Option(`${main("CmdBuy")} ${item.Word}`, "buy", false, !item.Direct));
    li.append(el("div", { className: "fields" },
      field("Name", el("input", { type: "text", value: item.Name, onchange() { item.Name = this.value.trim() || item.Word; changed(); } })),
      field("Command word", el("input", { type: "text", value: item.Word, onchange() { const w = cleanWord(this.value); if (w && w !== item.Word) { item.Word = w; item.TakeOver = []; } changed(); } })),
      field("Viewers type", how),
      field("Price", number(item, "Price", 0)),
      field("Level needed", number(item, "MinLevel", 1)),
      field("Cooldown, everyone (sec)", number(item, "Cooldown", 0)),
      field("Cooldown, per viewer (sec)", number(item, "UserCooldown", 0)),
      el("label", { className: "check" }, el("input", { type: "checkbox", checked: item.ModsFree, onchange() { item.ModsFree = this.checked; changed(); } }), " Free for mods"),
      el("p", { className: "muted small", textContent: action ? `Runs: ${action.group ? action.group + " / " : ""}${action.name}` : "" }),
      el("div", { className: "row" },
        button("Run it now", () => sb.call("testItem", { rsItem: item.Id }, "tested").then((n) => toast(`Ran "${n}".`)).catch((e) => toast(e.message))),
        button("Remove", () => { items = items.filter((x) => x !== item); changed(); }))));
    return li;
  }

  const cleanWord = (s) => s.toLowerCase().replace(/^!+/, "").replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 30);

  function renderShop() {
    $("shop-on").checked = settings.ShopEnabled;
    $("shop-live").checked = settings.ShopOnlyWhileLive;
    const list = $("shop-items");
    list.textContent = "";
    items.slice().sort((a, b) => a.MinLevel - b.MinLevel || a.Price - b.Price || a.Name.localeCompare(b.Name)).forEach((i) => list.appendChild(itemCard(i)));
    if (!items.length) list.appendChild(el("li", { className: "muted", textContent: "Nothing in the shop yet. Add some of your Streamer.bot actions and viewers can spend their coins on them." }));

    const undecided = items.filter((i) => clashes(i).length);
    const bulk = $("shop-bulk");
    bulk.hidden = undecided.length < 2;
    $("shop-bulk-text").textContent = `${undecided.length} items use a command Streamer.bot already has.`;
    $("shop-status").textContent = undecided.length ? `Choose for ${undecided.length === 1 ? "1 item" : undecided.length + " items"} first` : dirty ? "Not saved yet" : "";
    $("shop-save").disabled = !dirty || undecided.length > 0;
  }
  $("bulk-take").onclick = () => { items.filter((i) => clashes(i).length).forEach(takeOver); changed(); };
  $("bulk-buy").onclick = () => { items.filter((i) => clashes(i).length).forEach(useBuy); changed(); };
  $("shop-on").onchange = (e) => { settings.ShopEnabled = e.target.checked; changed(); };
  $("shop-live").onchange = (e) => { settings.ShopOnlyWhileLive = e.target.checked; changed(); };

  $("shop-save").onclick = async () => {
    try {
      const { ShopEnabled, ShopOnlyWhileLive } = settings;
      await D.save((s) => Object.assign(s, { Shop: items, ShopEnabled, ShopOnlyWhileLive }));
      dirty = false;
      toast("Shop saved.");
      await loadShop(true);
    } catch (e) {
      toast(e.message);
    }
  };

  async function loadShop(force) {
    if (dirty && !force) return; // don't throw away edits
    try {
      await refresh();
      items = copy(settings.Shop || []);
      renderShop();
    } catch (e) {
      $("shop-status").textContent = e.message;
    }
  }

  // ---- Add items ---------------------------------------------------------------
  const picked = new Set();
  function renderPicker() {
    const q = $("pick-search").value.trim().toLowerCase();
    const list = $("pick-list");
    list.textContent = "";
    let group = null;
    const inShop = new Set(items.map((i) => i.ActionId));
    for (const a of catalog.actions) {
      const words = a.commands.flatMap((id) => (catalog.commands.find((c) => c.id === id) || { words: [] }).words);
      if (q && !`${a.name} ${a.group} ${words.join(" ")}`.toLowerCase().includes(q)) continue;
      if (a.group !== group) list.appendChild(el("li", { className: "pick-group", textContent: (group = a.group) || "No group" }));
      const box = el("input", { type: "checkbox", checked: picked.has(a.id), onchange() { if (this.checked) picked.add(a.id); else picked.delete(a.id); count(); } });
      const note = inShop.has(a.id) ? "in the shop" : !a.enabled ? "switched off" : words.length ? "!" + words[0] : "";
      list.appendChild(el("li", {}, el("label", {}, box, el("span", { textContent: a.name }), el("small", { textContent: note }))));
    }
    if (!list.children.length) list.appendChild(el("li", { className: "muted", textContent: "No Streamer.bot actions match." }));
    count();
  }
  function count() {
    $("pick-add").disabled = !picked.size;
    $("pick-add").textContent = picked.size ? `Add ${picked.size} item${picked.size > 1 ? "s" : ""}` : "Add";
  }
  $("shop-add").onclick = () => { picked.clear(); $("pick-search").value = ""; $("picker").hidden = false; $("shop-main").hidden = true; renderPicker(); $("pick-search").focus(); };
  const closePicker = () => { $("picker").hidden = true; $("shop-main").hidden = false; };
  $("pick-cancel").onclick = closePicker;
  $("pick-search").oninput = renderPicker;
  $("pick-add").onclick = () => {
    const taken = new Set(items.map((i) => i.Word));
    const own = new Set(ownWords());
    for (const id of picked) {
      const a = actionOf(id);
      const known = a.commands.map((c) => catalog.commands.find((x) => x.id === c)).filter(Boolean).flatMap((c) => c.words);
      // Number commands (!39) mean nothing to viewers, so those items get a word from the action's name.
      const base = known.find((w) => /\D/.test(w) && !taken.has(w) && !own.has(w)) || cleanWord(a.name) || "item";
      let word = base;
      for (let n = 2; taken.has(word) || own.has(word); n++) word = base + n;
      taken.add(word);
      items.push({
        Id: "new" + Date.now().toString(36) + items.length, Word: word, Name: a.name, ActionId: id,
        Price: Math.max(0, Math.round(+$("pick-price").value || 0)), MinLevel: Math.max(1, Math.round(+$("pick-level").value || 1)),
        Cooldown: 30, UserCooldown: 0, Enabled: true, Direct: true, ModsFree: true, TakeOver: [],
      });
    }
    closePicker();
    changed();
  };

  // ---- Levels tab ----------------------------------------------------------------
  const levelsForm = $("levels");
  function actionSelect(value) {
    const s = el("select", { className: "action" }, new Option("No action", ""));
    const groups = new Map();
    for (const a of catalog.actions) {
      if (!groups.has(a.group)) groups.set(a.group, s.appendChild(el("optgroup", { label: a.group || "No group" })));
      groups.get(a.group).appendChild(new Option(a.name + (a.enabled ? "" : " (off)"), a.id));
    }
    if (value && !actionOf(value)) s.add(new Option("(deleted action)", value));
    s.value = value || "";
    return s;
  }
  function rankRow(r) {
    const row = el("div", { className: "rank-row" },
      el("input", { type: "number", min: "1", value: r.Level, className: "r-level", title: "From level" }),
      el("input", { type: "color", value: r.Color, className: "r-color", title: "Color" }),
      el("input", { type: "text", value: r.Name, className: "r-name", placeholder: "Rank name" }),
      el("input", { type: "number", min: "0", max: "100", value: r.Discount, className: "r-discount", title: "Percent off in the shop" }),
      button("×", () => row.remove(), "x"));
    const action = actionSelect(r.ActionId);
    action.title = "Streamer.bot action to run when someone reaches this rank";
    row.append(action);
    return row;
  }
  function preview() {
    const step = Math.max(1, +$("xp-step").value || 1);
    const per = Math.max(1, +$("xp-stream").value || 1);
    $("curve").textContent = "";
    for (const l of [2, 5, 10, 15, 20, 30, 50]) {
      const xp = (step * l * (l - 1)) / 2;
      const streams = Math.ceil(xp / per);
      $("curve").append(el("tr", {}, el("td", { textContent: "Level " + l }), el("td", { textContent: SR.fmt(xp) + " XP" }), el("td", { textContent: `${streams} stream${streams === 1 ? "" : "s"}` })));
    }
  }
  $("xp-step").oninput = $("xp-stream").oninput = preview;
  $("rank-add").onclick = () => $("ranks").appendChild(rankRow({ Level: 1, Name: "", Color: "#888888", Discount: 0, ActionId: "" }));

  async function loadLevels() {
    try {
      await refresh();
      D.fill(levelsForm, settings);
      $("ranks").replaceChildren(...settings.Ranks.map(rankRow));
      const pick = actionSelect(settings.LevelUpActionId);
      pick.id = "levelup-action";
      $("levelup-action").replaceWith(pick);
      preview();
      $("levels-status").textContent = "";
    } catch (e) {
      $("levels-status").textContent = e.message;
    }
  }
  levelsForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const Ranks = [...$("ranks").children].map((r) => ({
      Level: +r.querySelector(".r-level").value || 1,
      Name: r.querySelector(".r-name").value.trim(),
      Color: r.querySelector(".r-color").value,
      Discount: +r.querySelector(".r-discount").value || 0,
      ActionId: r.querySelector(".action").value,
    })).filter((r) => r.Name);
    const LevelUpActionId = $("levelup-action").value;
    try {
      await D.save((s) => Object.assign(D.read(levelsForm, s), { Ranks, LevelUpActionId }));
      await loadLevels();
      $("levels-status").textContent = "Saved ✓";
    } catch (e) {
      $("levels-status").textContent = e.message;
    }
  });
  $("test-level").onclick = () => sb.call("testAlert", {}, "tested").then(() => toast("Sent a test level-up to the alerts overlay.")).catch((e) => toast(e.message));

  // ---- Christmas tab ---------------------------------------------------------------
  const xmas = $("christmas");
  async function loadChristmas() {
    try {
      D.fill(xmas, await sb.call("getSettings", {}, "settings", 20000));
      $("christmas-status").textContent = "";
    } catch (e) {
      $("christmas-status").textContent = e.message;
    }
  }
  async function saveChristmas() {
    try {
      await D.save((s) => D.read(xmas, s));
      await loadChristmas();
      $("christmas-status").textContent = "Saved ✓";
    } catch (e) {
      $("christmas-status").textContent = e.message;
    }
  }
  xmas.addEventListener("submit", (ev) => { ev.preventDefault(); saveChristmas(); });
  const all = (on) => () => { xmas.querySelectorAll(".switch").forEach((c) => (c.checked = on)); saveChristmas(); };
  $("christmas-on").onclick = all(true);
  $("christmas-off").onclick = all(false);
  $("drop-present").onclick = () => sb.call("dropPresent", {}, "dropped").then(() => toast("Present dropped!")).catch((e) => toast(e.message));
  $("top-santa").onclick = () => sb.call("topSanta", {}, "santa").then(() => toast("Top Santa announced.")).catch((e) => toast(e.message));

  D.onReady(checkOwn);
  D.onTab("shop", () => loadShop());
  D.onTab("levels", loadLevels);
  D.onTab("christmas", loadChristmas);
})();
