// Platform registry: name, brand color and overlay badge for every supported
// platform. Chat adapters (twitch.js, ...) attach connect()/getAvatar() to these
// entries; a platform with no connect() shows as "coming soon" in the dock.
//
// Badge SVGs are static, trusted markup (inserted with innerHTML).
(function () {
  "use strict";
  const CH = (window.ChatHighlight = window.ChatHighlight || {});
  CH.platforms = CH.platforms || {};

  const META = {
    twitch: {
      label: "Twitch",
      color: "#9146FF",
      badge:
        '<svg viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#9146FF"/>' +
        '<path transform="translate(8 8)" fill="#fff" d="M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z"/></svg>',
    },
    youtube: {
      label: "YouTube",
      color: "#FF0000",
      badge:
        '<svg viewBox="0 0 48 34"><rect width="48" height="34" rx="9" fill="#FF0000"/>' +
        '<path d="M19.5 9.5v15l13-7.5z" fill="#fff"/></svg>',
    },
    facebook: {
      label: "Facebook",
      color: "#0866FF",
      badge:
        '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#0866FF"/>' +
        '<path transform="translate(8.5 9) scale(1.05)" fill="#fff" d="M15.12 5.32H17V2.14A26.11 26.11 0 0 0 14.26 2c-2.72 0-4.58 1.66-4.58 4.7v2.62H6.61v3.56h3.07V22h3.68v-9.12h3.06l.46-3.56h-3.52V7.05c0-1.03.28-1.73 1.76-1.73z"/></svg>',
    },
    tiktok: {
      label: "TikTok",
      color: "#FE2C55",
      badge: (() => {
        const d =
          "M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z";
        return (
          '<svg viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#000"/>' +
          `<path transform="translate(7.2 7.4)" fill="#25F4EE" d="${d}"/>` +
          `<path transform="translate(8.8 8.6)" fill="#FE2C55" d="${d}"/>` +
          `<path transform="translate(8 8)" fill="#fff" d="${d}"/></svg>`
        );
      })(),
    },
    kick: {
      label: "Kick",
      color: "#53FC18",
      badge:
        '<svg viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#53FC18"/>' +
        '<path fill="#000" d="M10 9h7v7h3v-3h3v-4h7v7h-3v3h-3v2h3v3h3v7h-7v-4h-3v-3h-3v7h-7z"/></svg>',
    },
  };

  // Not a chat platform: the badge for donations that arrive through Streamer.bot.
  META.donation = {
    label: "Donation",
    color: "#14804A",
    notChat: true,
    badge:
      '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="#14804A"/>' +
      '<path transform="translate(8 8)" fill="#fff" d="M12 21.5 3.2 12.7A5.6 5.6 0 0 1 11.1 4.8l.9.9.9-.9a5.6 5.6 0 0 1 7.9 7.9z"/></svg>',
  };

  for (const [id, meta] of Object.entries(META)) {
    CH.platforms[id] = Object.assign(CH.platforms[id] || {}, { id }, meta);
  }

  CH.isPlatformReady = (id) => !!(CH.platforms[id] && typeof CH.platforms[id].connect === "function");
})();
