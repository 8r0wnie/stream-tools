// Stream Rewards (BaldCoin) — settings for the dock and the leaderboard overlay.
// The Stream Tools setup wizard writes this file. Earn rates are NOT here: they
// live in Streamer.bot and are edited from the dock's Settings tab.
window.STREAM_REWARDS_CONFIG = {
  streamerbot: {
    host: "127.0.0.1",
    port: 8080,
    password: "",
    actionId: "b41dc0de-ba1d-4c01-8000-5e7a3e1d0001",
  },
  // Used by the dock's "Add to current scene" button.
  obs: {
    host: "127.0.0.1",
    port: 4455,
    password: "",
  },
  leaderboard: {
    title: "BaldCoin Leaderboard",
    count: 5,
    // top-left | top-right | bottom-left | bottom-right | center-left | center-right
    position: "top-right",
    scale: 1,
    // "xp" (default) or "coins" (current balance)
    show: "xp",
    // "season" (this season's XP and levels, default) or "alltime" (lifetime XP and Shine levels)
    board: "season",
  },
};
