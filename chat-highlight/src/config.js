// Chat Highlight — settings shared by the dock and the overlay.
// The setup wizard writes this file; you can also edit it by hand, then
// reload the dock and refresh the browser source in OBS.
window.CHAT_HIGHLIGHT_CONFIG = {
  // OBS → Tools → WebSocket Server Settings. Leave password "" if auth is disabled.
  obs: {
    host: "127.0.0.1",
    port: 4455,
    password: "",
  },

  // Default channel the dock connects to (you can also type it in the dock).
  twitch: {
    channel: "",
  },

  // Streamer.bot's WebSocket server, for donations. null = no donations.
  // e.g. { host: "127.0.0.1", port: 8080, password: "" }
  streamerbot: null,

  overlay: {
    // Seconds a highlight stays on screen. 0 = stay until you click "Hide".
    duration: 0,
    // bottom-left | bottom-center | bottom-right | top-left | top-center | top-right | center
    position: "bottom-left",
    // Size multiplier for the whole card (1 = designed for a 1920x1080 canvas).
    scale: 1,
    // Ring + name bar color: "rainbow" (random each time), "platform" (brand color) or "#rrggbb".
    color: "rainbow",
    // Put "@" in front of usernames.
    showAt: true,
  },
};
