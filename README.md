# Stream Tools

OBS add-ons for our stream, installed and updated with one wizard.

| Tool | What it does |
|---|---|
| **Chat Highlight** | Click a chat message in an OBS dock and it pops up on stream (avatar, @name, message, platform badge). Cheers, subs, gift subs and donations get their own celebration card and tab. |
| **BaldCoin** | Viewer rewards. Viewers earn BaldCoin + XP for chatting, watching, cheering, subs and channel point redemptions. Runs inside Streamer.bot; OBS dock + leaderboard overlay; `!stats`, `!leaderboard` in chat. |

## Install on the streaming PC

First time: copy `dist\Stream Tools Setup` (from `build.ps1`, or unzip the latest
release's `Stream-Tools-Setup.zip`) and double-click **Install Stream Tools.bat**.

After that: Start menu → **Stream Tools** → **Check for updates**. It downloads the
latest GitHub release and reinstalls with the saved settings.

If the BaldCoin dock says the engine isn't working: **Stream Tools** → **Repair BaldCoin**.
It reinstalls the engine action, switches it on, starts Streamer.bot, tests the engine
and shows any error from Streamer.bot's log. Balances are kept.

## Releasing an update

1. Make changes, then bump `version` in `version.json`.
2. Run `build.ps1`, which creates `dist\Stream-Tools-Setup.zip`.
3. Publish a GitHub release tagged `v<version>` with that zip attached:
   `gh release create v1.0.1 dist/Stream-Tools-Setup.zip --title "v1.0.1" --notes "What changed"`

The docks show an "update available" banner. The streaming PC installs it from the
Start menu shortcut.

## Layout

```
chat-highlight/src/          Chat Highlight dock + overlay
stream-rewards/src/          BaldCoin dock + leaderboard overlay
stream-rewards/streamerbot/  RewardsEngine.cs, the C# action the installer puts in Streamer.bot
shared/js/                   OBS + Streamer.bot WebSocket clients, update check (copied into each tool)
installer/                   setup wizard (setup.ps1), Streamer.bot file editing (lib/)
version.json                 version + GitHub repo the updater checks
build.ps1                    builds dist/
```

## How Chat Highlight's paid highlights work

- **Cheers, subs, gift subs:** read from Twitch chat (no login). A gift bomb shows as one card.
- **Donations:** Streamer.bot's WebSocket server relays tips from the services connected under its
  Integrations (`js/donations.js`). Needs Streamer.bot set up by the installer (BaldCoin ticked).
- **Adding superchats etc.:** emit a normal message with an `event` (see `js/events.js`).

## How BaldCoin works

- **Engine:** the "Stream Rewards Engine" action in Streamer.bot (its own blocking queue) handles chat,
  cheers, subs, gift subs, gift bombs, channel point redemptions, Present Viewers (watch time) and
  stream online/offline.
- **Data:** stored in `<Streamer.bot>\data\stream-rewards\`: `viewers.json`, daily backups (30 days),
  and `history\*.jsonl` (every change, for undo/audit).
- **Earning:** only while live (Twitch online event, or OBS is streaming).
  Chat pays 5, then 4/3/2/1 for each further message less than 30 seconds after the previous one.
- **Dock and overlay:** they call the engine via Streamer.bot's WebSocket server (`DoAction` with `rsCommand`),
  and the engine answers with `CPH.WebsocketBroadcastJson`.
- **Installer:** edits Streamer.bot's `actions.json` / `settings.json` with Streamer.bot's own
  Newtonsoft.Json while it's closed, so the files round-trip byte for byte. It adds one trigger per
  channel point reward. Re-run setup after creating new rewards.
