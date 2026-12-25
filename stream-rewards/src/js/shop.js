// BaldCoin dock: Shop, Levels and Themes tabs. Everything that connects BaldCoin to the
// Streamer.bot actions and commands on this PC is set up here.
(function () {
  "use strict";
  const SR = window.StreamRewards;
  const ST = window.StreamTools;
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
  // The color is the level's rarity, so it follows the level box.
  function rankRow(r) {
    const level = el("input", { type: "number", min: "1", max: String(settings.MaxLevel || 100), value: r.Level, className: "r-level", title: "From level" });
    const swatch = el("span", { className: "r-rarity" });
    const paint = () => { swatch.title = ST.paintRarity(swatch, +level.value || 1, settings.MaxLevel).name; showDiscounts(); };
    level.oninput = paint;
    const discount = el("input", { type: "number", min: "0", max: "90", value: r.Discount, className: "r-discount", title: "Extra percent off in the shop. Every rank reached adds its own, so they add up." });
    discount.oninput = showDiscounts;
    const row = el("div", { className: "rank-row" },
      level,
      swatch,
      el("input", { type: "text", value: r.Name, className: "r-name", placeholder: "Rank name" }),
      discount,
      el("span", { className: "r-total", title: "What someone at this rank gets off in total" }),
      button("×", () => { row.remove(); showDiscounts(); }, "x"));
    setTimeout(paint);
    const action = actionSelect(r.ActionId);
    action.title = "Streamer.bot action to run when someone reaches this rank";
    row.append(action);
    return row;
  }
  // Running total under each rank: what someone at that rank gets off in the shop (capped at 90%).
  function showDiscounts() {
    const rows = [...$("ranks").children].sort((a, b) => (+a.querySelector(".r-level").value || 1) - (+b.querySelector(".r-level").value || 1));
    let total = 0;
    for (const r of rows) {
      total += +r.querySelector(".r-discount").value || 0;
      r.querySelector(".r-total").textContent = "= " + Math.min(90, total) + "%";
    }
  }
  // ---- Level curve calculator ------------------------------------------------
  // Same formula as XpFor() in RewardsEngine.cs: level L costs first + growth * (L - 2) more than L-1,
  // with growth chosen so the top level takes exactly maxXp.
  function xpFor(level, maxLevel, maxXp, first) {
    if (level <= 1) return 0;
    if (level >= maxLevel) return maxXp;
    const growth = Math.max(0, (maxXp - first * (maxLevel - 1)) / (((maxLevel - 1) * (maxLevel - 2)) / 2));
    const n = level - 1;
    return Math.round(first * n + (growth * n * (n - 1)) / 2);
  }
  function levelFor(xp, maxLevel, maxXp, first) {
    let l = 1;
    while (l < maxLevel && xpFor(l + 1, maxLevel, maxXp, first) <= xp) l++;
    return l;
  }
  // What one stream pays without bonuses: watching, the first-chat bonus, and messages sent far enough
  // apart that each pays the full chat amount.
  function perStream(s, hours, msgs) {
    const watch = Math.floor((hours * 60) / Math.max(1, s.WatchMinutes)) * s.WatchPoints;
    return { watch, regular: watch + (msgs > 0 ? s.FirstChatBonus : 0) + msgs * s.ChatPointsMax };
  }
  function plan() {
    const max = settings.MaxLevel || 100;
    const hours = Math.max(0.5, +$("plan-hours").value || 2);
    const msgs = Math.max(0, +$("plan-msgs").value || 0);
    const streams = Math.max(1, +$("plan-streams").value || 1);
    const per = perStream(settings, hours, msgs);
    const maxXp = Math.max(max - 1, Math.round((per.regular * streams) / 100) * 100);
    const first = Math.max(1, Math.min(Math.floor(maxXp / (max - 1)), +$("xp-first").value || 1));
    return { max, streams, per, maxXp, first };
  }
  function preview() {
    const p = plan();
    $("curve-sum").textContent = `A regular earns about ${SR.fmt(p.per.regular)} XP a stream (watching only: ${SR.fmt(p.per.watch)}). Level ${p.max} takes ${SR.fmt(p.maxXp)} XP; level 2 costs ${p.first}, level ${p.max} costs ${SR.fmt(p.maxXp - xpFor(p.max - 1, p.max, p.maxXp, p.first))}.`;
    $("curve").textContent = "";
    const cell = (xp) => {
      const l = levelFor(xp, p.max, p.maxXp, p.first);
      const td = el("td", { textContent: `Lv ${l} ` });
      const tag = el("span", { className: "r-band" });
      tag.textContent = ST.paintRarity(tag, l, p.max).name;
      td.append(tag);
      return td;
    };
    for (let n = 1; n <= Math.max(12, p.streams + 3); n++)
      $("curve").append(el("tr", {}, el("td", { textContent: String(n) }), cell(p.per.watch * n), cell(p.per.regular * n)));
  }
  for (const id of ["plan-hours", "plan-msgs", "plan-streams", "xp-first"]) $(id).oninput = () => { preview(); shinePreview(); };

  // ---- Shine: same formula as ShineXpFor() in RewardsEngine.cs ------------
  const shineXp = (p, first, growth) => first * p + (growth * p * (p - 1)) / 2;
  function shineFor(xp, first, growth) {
    let p = 0;
    while (shineXp(p + 1, first, growth) <= xp) p++;
    return p;
  }
  function shinePreview() {
    const first = Math.max(1, +$("pg-first").value || 1);
    const growth = Math.max(0, +$("pg-growth").value || 0);
    const every = Math.max(1, +$("pg-every").value || 1);
    const max = Math.max(0, +$("pg-max").value || 0);
    const per = plan().per.regular;
    const weeks = Math.max(1, +$("season-weeks").value || 12);
    const at = (streams) => shineFor(per * streams, first, growth);
    const one = at(weeks), year = at(50), three = at(150);
    $("pg-sum").textContent = `A regular (${SR.fmt(per)} XP a stream, weekly) reaches about Shine level ${one} after one season, ${year} after a year and ${three} after three years. ` +
      `That's ${Math.min(max, Math.floor(year / every))}% off after a year, up to ${max}% at Shine level ${every * max}.`;
  }
  for (const id of ["pg-first", "pg-growth", "pg-every", "pg-max", "season-weeks"]) $(id).oninput = shinePreview;

  // ---- Seasons -------------------------------------------------------------------
  // Two clicks, because it can't be undone (OBS docks can't show confirm dialogs).
  let season = null;
  let armed = null;
  function showSeason(st) {
    season = st.season;
    const week = Math.floor((Date.now() - new Date(st.seasonStart)) / (7 * 864e5)) + 1;
    $("season-now").textContent = `Season ${st.season} started ${new Date(st.seasonStart).toLocaleDateString()} (week ${week} of ${st.seasonWeeks}).`;
    $("season-start").textContent = `End season ${st.season} and start season ${st.season + 1}`;
  }
  $("season-start").onclick = async () => {
    const btn = $("season-start");
    if (!armed) {
      btn.textContent = `Click again to end season ${season}. This can't be undone.`;
      armed = setTimeout(() => { armed = null; btn.textContent = `End season ${season} and start season ${season + 1}`; }, 6000);
      return;
    }
    clearTimeout(armed);
    armed = null;
    btn.disabled = true;
    try {
      const st = await sb.call("startSeason", { rsSeason: season }, "status", 30000);
      showSeason(st);
      D.showStatus(st);
      toast(`Season ${st.season} has started. Everyone is back to level 1.`);
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
  };
  $("rank-add").onclick = () => $("ranks").appendChild(rankRow({ Level: 1, Name: "", Discount: 0, ActionId: "" }));

  async function loadLevels() {
    try {
      await refresh();
      D.fill(levelsForm, settings);
      $("ranks").replaceChildren(...settings.Ranks.map(rankRow));
      const pick = actionSelect(settings.LevelUpActionId);
      pick.id = "levelup-action";
      $("levelup-action").replaceWith(pick);
      preview();
      shinePreview();
      showSeason(await sb.call("status", {}, "status"));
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
      Discount: +r.querySelector(".r-discount").value || 0,
      ActionId: r.querySelector(".action").value,
    })).filter((r) => r.Name);
    const LevelUpActionId = $("levelup-action").value;
    try {
      const { maxXp, first } = plan();
      await D.save((s) => Object.assign(D.read(levelsForm, s), { Ranks, LevelUpActionId, MaxLevelXp: maxXp, FirstLevelXp: first }));
      await loadLevels();
      $("levels-status").textContent = "Saved ✓";
    } catch (e) {
      $("levels-status").textContent = e.message;
    }
  });
  $("test-level").onclick = () => sb.call("testAlert", {}, "tested").then(() => toast("Sent a test level-up to the alerts overlay.")).catch((e) => toast(e.message));

  // ---- Themes tab (theme packs + the Christmas extras) ------------------------------
  const xmas = $("themes");
  const themeInput = xmas.querySelector('[data-key="Theme"]');
  const T = ST.themes;
  function showThemes() {
    const grid = $("theme-grid");
    const now = themeInput.value || "none";
    const today = T.name("auto");
    const choices = [{ id: "none", emoji: "🚫", name: "No theme" }, { id: "auto", emoji: "📅", name: "Automatic by date", note: `today: ${today}` }, ...T.list];
    grid.replaceChildren();
    let group = "";
    for (const t of choices) {
      if (t.group && t.group !== group) grid.appendChild(el("h4", { textContent: (group = t.group) }));
      const b = button("", () => {
        themeInput.value = t.id;
        showThemes();
        saveChristmas();
      }, "theme" + (t.id === now ? " on" : ""));
      b.append(el("span", { className: "emoji", textContent: t.emoji }), el("span", { className: "name", textContent: t.name }));
      if (t.note) b.append(el("small", { textContent: t.note }));
      b.title = t.note ? `${t.name}: ${t.note}` : t.name;
      grid.appendChild(b);
    }
  }
  async function loadChristmas() {
    try {
      D.fill(xmas, await sb.call("getSettings", {}, "settings", 20000));
      showThemes();
      $("themes-status").textContent = "";
    } catch (e) {
      $("themes-status").textContent = e.message;
    }
  }
  async function saveChristmas() {
    try {
      await D.save((s) => D.read(xmas, s));
      await loadChristmas();
      const id = themeInput.value;
      $("themes-status").textContent = "Saved ✓ " + (id === "none" ? "No theme" : id === "auto" ? `Automatic (${T.name("auto")} today)` : T.name(id));
    } catch (e) {
      $("themes-status").textContent = e.message;
    }
  }
  xmas.addEventListener("submit", (ev) => { ev.preventDefault(); saveChristmas(); });
  const all = (on) => () => {
    xmas.querySelectorAll(".switch").forEach((c) => (c.checked = on));
    if (on) themeInput.value = "christmas";
    else if (themeInput.value === "christmas") themeInput.value = "none";
    showThemes();
    saveChristmas();
  };
  $("christmas-on").onclick = all(true);
  $("christmas-off").onclick = all(false);
  $("drop-present").onclick = () => sb.call("dropPresent", {}, "dropped").then(() => toast("Present dropped!")).catch((e) => toast(e.message));
  $("top-santa").onclick = () => sb.call("topSanta", {}, "santa").then(() => toast("Top Santa announced.")).catch((e) => toast(e.message));

  D.onReady(checkOwn);
  D.onTab("shop", () => loadShop());
  D.onTab("levels", loadLevels);
  D.onTab("themes", loadChristmas);
})();
