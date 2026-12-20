// Platforms whose chat connection isn't built yet. The overlay already has their
// badges (meta.js), so adding one means writing js/platforms/<id>.js with:
//
//   Object.assign(ChatHighlight.platforms.<id>, {
//     placeholder: "what to type in the dock",
//     connect(channel, { onStatus, onMessage, onDelete }) { ...; return { disconnect() {} }; },
//     getAvatar(message) { return Promise.resolve(url or null); },
//   });
//
// ...and emitting normalized messages:
//   { id, platform, userId, username, displayName, color, roles: [{id,label}],
//     parts: [{type:"text",text} | {type:"emote",name,url}], text, isAction,
//     timestamp, avatar, event }
//   `event` is only for paid messages (superchats, memberships, Kick gifts...):
//   see js/events.js. The dock and overlay do the rest.
//
// What each one needs (notes for whoever builds it):
(function () {
  "use strict";
  const CH = (window.ChatHighlight = window.ChatHighlight || {});
  const notes = {
    youtube:
      "YouTube Data API key; find the live video's activeLiveChatId, then poll liveChatMessages (avatars included in each message). Watch the daily API quota.",
    facebook:
      "Facebook app + Page access token; read live_comments via the Graph API streaming endpoint for the live video.",
    tiktok:
      "No official chat API; needs a small local relay (e.g. a TikTok-Live-Connector based helper) that forwards chat over a local WebSocket.",
    kick:
      "Public Pusher WebSocket per chatroom; needs the channel's chatroom id (Kick's API is behind Cloudflare, so may need a local relay).",
  };
  for (const [id, note] of Object.entries(notes)) {
    if (CH.platforms[id] && !CH.platforms[id].connect) CH.platforms[id].comingSoon = note;
  }
})();
