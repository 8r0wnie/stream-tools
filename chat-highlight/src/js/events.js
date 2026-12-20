// Paid highlights: cheers, subs, gift subs, donations (and superchats later).
// A normal message becomes one by carrying an `event`:
//   { kind: "cheer" | "sub" | "gift" | "donation" | "superchat",
//     amount:   short text for the chip, e.g. "500 bits", "18 months", "$5.00"
//     label:    small line above the message, e.g. "Resubscribed · Tier 1"
//     headline: full sentence shown big when there is no message
//     level:    1-3, how big the celebration is
//     color:    optional #rrggbb (e.g. a superchat's own tier color) }
(function () {
  "use strict";
  const CH = (window.ChatHighlight = window.ChatHighlight || {});

  // Static, trusted SVGs (inserted with innerHTML).
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${d}"/></svg>`;
  const HEART = svg("M12 21.5 3.2 12.7A5.6 5.6 0 0 1 11.1 4.8l.9.9.9-.9a5.6 5.6 0 0 1 7.9 7.9z");
  CH.eventKinds = {
    cheer: { color: "#9C3EE8", icon: svg("M12 1.5 20 13l-8 9.5L4 13zM12 6l-4.6 6.6L12 11l4.6 1.6z") },
    sub: { color: "#772CE8", icon: svg("m12 1.8 3.1 6.5 7.1.9-5.2 4.9 1.3 7.1-6.3-3.5-6.3 3.5L7 14.1 1.8 9.2l7.1-.9z") },
    gift: { color: "#D81B7A", icon: svg("M2 7h4.2A3 3 0 0 1 12 4.6 3 3 0 0 1 17.8 7H22v4.5H2zM3.5 13H11v8.5H3.5zM13 13h7.5v8.5H13z") },
    donation: { color: "#14804A", icon: HEART },
    superchat: { color: "#1565C0", icon: HEART },
  };

  CH.eventKind = (event) => CH.eventKinds[event.kind] || CH.eventKinds.donation;
  CH.eventColor = (event) => (CH.isHexColor(event.color) ? event.color : CH.eventKind(event).color);

  // "$5.00"; falls back to "5 XYZ" for unknown currencies.
  CH.formatMoney = function (amount, currency) {
    const code = String(currency || "").trim().toUpperCase();
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(amount);
    } catch (_) {
      return `${Number(amount).toLocaleString("en-US")} ${code}`.trim();
    }
  };

  // Examples for the dock's Test button and overlay.html?demo=1&event=...
  const text = (t) => [{ type: "text", text: t }];
  CH.sampleMessages = {
    chat: {
      platform: "twitch",
      displayName: "ChatHighlight",
      parts: text("This is how a highlighted chat message will look on stream. Looking good!"),
    },
    cheer: {
      platform: "twitch",
      displayName: "BitsFan",
      parts: text("That was the best play I've seen all week!"),
      event: { kind: "cheer", amount: "500 bits", label: "Cheered", headline: "Cheered 500 bits!", level: 2 },
    },
    sub: {
      platform: "twitch",
      displayName: "LoyalViewer",
      parts: text("A year and a half of the best chat on Twitch"),
      event: { kind: "sub", amount: "18 months", label: "Resubscribed · Tier 1", headline: "Subscribed for 18 months!", level: 2 },
    },
    gift: {
      platform: "twitch",
      displayName: "GenerousGifter",
      parts: [],
      event: { kind: "gift", amount: "10 subs", label: "Gifted subs · Tier 1", headline: "Gifted 10 subs to the community!", level: 3 },
    },
    donation: {
      platform: "donation",
      displayName: "Kind Stranger",
      parts: text("Keep up the great work!"),
      event: { kind: "donation", amount: "$25.00", label: "Donated", headline: "Donated $25.00!", level: 2 },
    },
  };
})();
