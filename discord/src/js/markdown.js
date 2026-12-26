// Discord-style formatting -> DOM, for the dock and the overlay.
// Builds elements and text nodes only (never innerHTML), so nothing in a message can run as code.
(function () {
  "use strict";
  const DC = (window.StreamDiscord = window.StreamDiscord || {});

  // One pattern for every inline format, tried left to right. Group numbers are used below.
  const INLINE = new RegExp(
    [
      /(`+)([\s\S]*?[^`])\1(?!`)/.source, // 1,2 inline code
      /\|\|([\s\S]+?)\|\|/.source, // 3 spoiler
      /\*\*([\s\S]+?)\*\*(?!\*)/.source, // 4 bold
      /__([\s\S]+?)__(?!_)/.source, // 5 underline
      /\*([^\s*](?:[\s\S]*?[^\s*])?)\*(?!\*)/.source, // 6 italic *
      /\b_((?:__|\\[\s\S]|[^\\_])+?)_\b/.source, // 7 italic _
      /~~([\s\S]+?)~~/.source, // 8 strikethrough
      /\[([^\]\n]+)\]\(\s*<?(https?:\/\/[^\s)>]+)>?\s*\)/.source, // 9,10 masked link
      /<?(https?:\/\/[^\s<>]+[^\s<>.,:;"')\]!?])>?/.source, // 11 bare link
      /<@!?(\d+)>/.source, // 12 user mention
      /<@&(\d+)>/.source, // 13 role mention
      /<#(\d+)>/.source, // 14 channel mention
      /<(a?):(\w+):(\d+)>/.source, // 15,16,17 custom emoji
      /<t:(-?\d{1,13})(?::([tTdDfFR]))?>/.source, // 18,19 timestamp
      /(@everyone|@here)/.source, // 20
      /\\([*_~`|\\<>#\-[\]()])/.source, // 21 escaped character
    ].join("|"),
    "g"
  );

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function stamp(unix, style) {
    const d = new Date(Number(unix) * 1000);
    if (isNaN(d)) return "?";
    const opt = {
      t: { hour: "numeric", minute: "2-digit" },
      T: { hour: "numeric", minute: "2-digit", second: "2-digit" },
      d: { month: "numeric", day: "numeric", year: "numeric" },
      D: { month: "long", day: "numeric", year: "numeric" },
      f: { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" },
      F: { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" },
    };
    if (style === "R") {
      const s = Math.round((d - Date.now()) / 1000);
      const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
      const a = Math.abs(s);
      if (a < 60) return rtf.format(s, "second");
      if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
      if (a < 86400) return rtf.format(Math.round(s / 3600), "hour");
      if (a < 2592000) return rtf.format(Math.round(s / 86400), "day");
      if (a < 31536000) return rtf.format(Math.round(s / 2592000), "month");
      return rtf.format(Math.round(s / 31536000), "year");
    }
    return d.toLocaleString("en-US", opt[style] || opt.f);
  }

  function inline(text, ctx, out) {
    INLINE.lastIndex = 0;
    let last = 0;
    let m;
    while ((m = INLINE.exec(text))) {
      if (m.index > last) out.appendChild(document.createTextNode(text.slice(last, m.index)));
      last = INLINE.lastIndex;
      out.appendChild(token(m, ctx));
      if (m[0] === "") INLINE.lastIndex++; // never loop on an empty match
    }
    if (last < text.length) out.appendChild(document.createTextNode(text.slice(last)));
    return out;
  }

  // Nested formats reuse the same global pattern, so save and restore its position.
  function nested(tag, cls, inner, ctx) {
    const keep = INLINE.lastIndex;
    const e = inline(inner, ctx, el(tag, cls));
    INLINE.lastIndex = keep;
    return e;
  }

  function token(m, ctx) {
    const names = ctx.names || {};
    if (m[2] !== undefined) return el("code", "md-code", m[2].replace(/^ (.*) $/s, "$1"));
    if (m[3] !== undefined) {
      const s = nested("span", "md-spoiler", m[3], ctx);
      s.title = "Spoiler: click to reveal";
      s.addEventListener("click", (e) => {
        if (!s.classList.contains("shown")) e.stopPropagation();
        s.classList.add("shown");
      });
      return s;
    }
    if (m[4] !== undefined) return nested("strong", "", m[4], ctx);
    if (m[5] !== undefined) return nested("u", "", m[5], ctx);
    if (m[6] !== undefined) return nested("em", "", m[6], ctx);
    if (m[7] !== undefined) return nested("em", "", m[7], ctx);
    if (m[8] !== undefined) return nested("s", "", m[8], ctx);
    if (m[9] !== undefined) return link(nested("span", "", m[9], ctx), m[10], ctx);
    if (m[11] !== undefined) return link(el("span", "", m[11]), m[11], ctx);
    if (m[12] !== undefined) return el("span", "md-mention", "@" + ((names.users || {})[m[12]] || "unknown"));
    if (m[13] !== undefined) {
      const r = (names.roles || {})[m[13]];
      const e = el("span", "md-mention", "@" + (r ? r.name : "role"));
      if (r && r.color) e.style.color = r.color;
      return e;
    }
    if (m[14] !== undefined) return el("span", "md-mention", "#" + ((names.channels || {})[m[14]] || "channel"));
    if (m[17] !== undefined) {
      const img = el("img", "md-emoji");
      img.alt = ":" + m[16] + ":";
      img.title = ":" + m[16] + ":";
      img.src = `https://cdn.discordapp.com/emojis/${m[17]}.${m[15] ? "gif" : "webp"}?size=48`;
      img.referrerPolicy = "no-referrer";
      img.onerror = () => img.replaceWith(document.createTextNode(img.alt));
      return img;
    }
    if (m[18] !== undefined) {
      const e = el("span", "md-time", stamp(m[18], m[19]));
      e.title = new Date(Number(m[18]) * 1000).toLocaleString();
      return e;
    }
    if (m[20] !== undefined) return el("span", "md-mention", m[20]);
    if (m[21] !== undefined) return document.createTextNode(m[21]);
    return document.createTextNode(m[0]);
  }

  // Links never navigate (in an OBS dock that would open a stray browser window): the dock copies them on click.
  function link(inner, url, ctx) {
    const e = el("span", "md-link");
    e.appendChild(inner);
    e.title = url;
    e.dataset.url = url;
    if (ctx.onLink) e.addEventListener("click", (ev) => ctx.onLink(url, ev));
    return e;
  }

  // Lines: headers, -# small text, quotes, list items. Code blocks are cut out first.
  function lines(text, ctx, out) {
    const rows = text.split("\n");
    let quote = null;
    for (let i = 0; i < rows.length; i++) {
      let line = rows[i];
      if (line.startsWith(">>> ")) {
        const q = el("blockquote", "md-quote");
        inlineLines(rows.slice(i).join("\n").slice(4), ctx, q);
        out.appendChild(q);
        return out;
      }
      if (line.startsWith("> ") || line === ">") {
        if (!quote) {
          quote = el("blockquote", "md-quote");
          out.appendChild(quote);
        } else quote.appendChild(document.createElement("br"));
        inline(line.slice(2), ctx, quote);
        continue;
      }
      quote = null;
      let m;
      if ((m = /^(#{1,3}) (.+)$/.exec(line))) out.appendChild(inline(m[2], ctx, el("div", "md-h" + m[1].length)));
      else if ((m = /^-# (.+)$/.exec(line))) out.appendChild(inline(m[1], ctx, el("div", "md-sub")));
      else if ((m = /^(\s*)[-*] (.+)$/.exec(line))) {
        const li = el("div", "md-li");
        li.style.paddingLeft = 14 + Math.min(m[1].length, 6) * 6 + "px";
        out.appendChild(inline(m[2], ctx, li));
      } else {
        const span = inline(line, ctx, el("span"));
        out.appendChild(span);
        if (i < rows.length - 1 && !/^(#{1,3} |-# |\s*[-*] |> |>>> )/.test(rows[i + 1])) out.appendChild(document.createElement("br"));
      }
    }
    return out;
  }

  function inlineLines(text, ctx, out) {
    text.split("\n").forEach((l, i) => {
      if (i) out.appendChild(document.createElement("br"));
      inline(l, ctx, out);
    });
  }

  // Renders Discord text into `out` (an element). ctx: { names, onLink(url) }.
  DC.renderMarkdown = function (text, ctx, out) {
    out = out || el("div");
    ctx = ctx || {};
    const CODE = /```(?:([\w+#.-]{1,20})\n)?([\s\S]*?)```/g;
    let last = 0;
    let m;
    while ((m = CODE.exec(text))) {
      if (m.index > last) lines(text.slice(last, m.index).replace(/\n$/, ""), ctx, out);
      out.appendChild(el("pre", "md-pre", m[2].replace(/^\n/, "").replace(/\n$/, "")));
      last = CODE.lastIndex;
    }
    if (last < text.length) lines(text.slice(last).replace(/^\n/, ""), ctx, out);
    return out;
  };

  DC.formatStamp = stamp;
})();
