# Stream Tools

OBS add-ons for our stream, installed and updated with one wizard.

| Tool | What it does |
|---|---|
| **Chat Highlight** | Click a chat message in an OBS dock and it pops up on stream (avatar, @name, message, platform badge). Cheers, subs, gift subs and donations get their own celebration card and tab. |
| **Discord** | Your own Discord bot in OBS: browse chosen channels in a dock, put a post or one picture on stream with one click (with a queue), approve new members for an on-stream welcome, and post or reply in Discord. Runs inside Streamer.bot; OBS dock + featured-content and join-alert overlays. |
| **BaldCoin** | Viewer rewards. Viewers earn BaldCoin + XP for chatting, watching, cheering, subs and channel point redemptions, level up through ranks, gift coins to each other and spend them on your Streamer.bot actions. Runs inside Streamer.bot; OBS dock + leaderboard and alerts overlays. |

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
stream-rewards/src/          BaldCoin dock + leaderboard and alerts overlays
stream-rewards/streamerbot/  RewardsEngine.cs, the C# action the installer puts in Streamer.bot
discord/src/                 Discord dock + overlay.html (featured posts) + alerts.html (join alerts)
discord/streamerbot/         DiscordEngine.cs, the C# action that holds the Discord bot connection
shared/js/                   OBS + Streamer.bot WebSocket clients, update check (copied into each tool)
installer/                   setup wizard (setup.ps1), Streamer.bot file editing + Discord bot guide (lib/)
version.json                 version + GitHub repo the updater checks
build.ps1                    builds dist/
```

## Moving and resizing things on screen

Every dock has a **Layout** button. It opens one shared editor with a live picture of the current
scene and a box for each overlay element that's running (chat highlight, BaldCoin leaderboard,
BaldCoin alerts, Discord post, Discord join alert).

- Drag a box to move it; drag a corner, scroll the mouse wheel over it, or use the Size slider to resize.
  Boxes snap to the screen edges, the safe margin and the centre (hold Alt to stop snapping). Arrow keys nudge.
- The overlays move live as you drag. "Show the boxes in OBS too" outlines them on the overlays themselves
  while the editor is open (on by default unless you're live or recording).
- **Reset** puts one element back on its old position setting; **Reset all** (two clicks) does every one.
- The layout is saved in OBS (obs-websocket persistent data, slot `stream-tools-layout`), so it's shared by
  all docks and kept through updates. Elements you never moved keep the position from config.js / the
  Discord look settings. The code is `shared/js/layout.js`.
- A box is the biggest the element gets; the element hugs the side of its box nearest the screen edge.
  The overlay browser sources must cover the whole canvas (as "Add to current scene" makes them).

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
- **Levels:** stop at `MaxLevel` (100), which takes `MaxLevelXp` in all (3,700). Level 2 costs `FirstLevelXp` (20) and each level
  after costs the same bit more than the one before. The dock's Levels tab works `MaxLevelXp` out from a plan: stream length,
  messages a regular sends, and streams to reach 100 (2 h, 30, 9), using the earn rates without bonuses (~415 XP a stream).
  21 ranks, a new name every 5 levels (Full Mop to Grand Baldmaster). Each rank adds its own shop discount, and they add up
  (1% per rank, 6% at 100: 25% in all, capped at 90%), plus an optional Streamer.bot action.
- **Seasons:** levels, ranks and rank discounts are per season, from `SeasonXp`. The dock's Levels tab starts the next season
  (two clicks): everyone's level and place are kept in their `Seasons` list and in `seasons\season-N.json`, the top 3 go to chat,
  and season XP goes back to 0. Coins, lifetime `Xp`, Shine levels and stats stay. Upgrading from 1.2.0 starts season 1 with everyone
  at level 1; their earlier XP stays as lifetime XP (old file kept as `viewers.json.before-1.3.0`).
- **Shine levels:** the persistent level (like Diablo's paragon), from lifetime XP, never reset. Shine level S takes
  `ShineFirstXp * S + ShineGrowthXp * S(S-1)/2` (500 and 25: Shine 10 = 6,125, Shine 25 = 20,000). +1% shop discount every `ShineDiscountEvery` (10) Shine levels, up to `ShineDiscountMax` (10%),
  on top of the season rank's. Shown in `!stats`, the dock and the all-time leaderboard (`!leaderboard all`, overlay `?board=alltime`).
- **Rarity colors:** like loot in games, by level: Common (white) 1-19, Uncommon (green) 20-39, Rare (blue) 40-59, Epic (purple)
  60-79, Legendary (orange) 80-99, Mythic (rainbow) at 100. One table in `shared/js/rarity.js`, mirrored by `RarityNames` /
  `RarityColors` in the engine. Used by Chat Highlight cards, level-up alerts, the leaderboard and the dock.
- **Chat Highlight cards:** Chat Highlight asks the engine for the viewer's profile (`profile`) and shows the rank tag and
  BaldCoin balance above the name, the level under the picture, and a frame from Epic up (Twitch viewers only).
- **Upgrading from 1.2.0:** the engine converts the old 7 ranks once (`RanksVersion`). Untouched defaults become the 21 new
  ranks; edited ranks are kept, with discounts turned into per-rank steps. The old file is kept as `settings.json.before-1.3.0`.
- **Chat:** `!baldcoin` / `!bald` / `!stats` reply with balance, level, rank, watch time and a random fun stat. The bot also posts
  gifts, purchases, level-ups, presents, and BaldCoin earned from cheers and subs (Settings > Chat bot). Everything goes out through
  Streamer.bot's bot account, or the broadcaster's if there isn't one.
- **`!help` / `!cmds`:** the bot replies with BaldCoin's commands (only the features that are on), then this PC's Streamer.bot
  commands everyone can use, then sub-only ones. Built from Streamer.bot's `data\commands.json` (read only, refreshed every
  minute), so it stays current. Mod-only commands and ones for named people are never listed; more can be left out in
  Settings > Command list, which also previews it. Long lists split into pages (`!help 2`). Your own `!commands` in Streamer.bot is left alone.
- **Gifting:** `!gift @name 100` moves coins, never XP.
- **Shop:** each item runs a Streamer.bot action with the buyer as `user` / `userName` / `userId`, like a normal command would.
  The dock's Shop tab lists this PC's actions and commands (`catalog`). If Streamer.bot already has the command, you choose per item:
  BaldCoin takes it over, or viewers use `!buy word`. Taken-over commands are switched off in Streamer.bot and listed in
  `taken-commands.json`; they're switched back on when the item is removed, and by the uninstaller.
- **Theme packs** (`shared/js/themes.js`): a hat on the picture, a garland and falling (or rising) things on the alerts, the leaderboard and Chat Highlight cards. Picked in the BaldCoin dock's Themes tab (setting `Theme`); Chat Highlight follows it unless its own picker says otherwise. Themes: Christmas, New Year's, Valentine's Day, St. Patrick's Day, Patriotic (Memorial Day, July 4th, Veterans Day), Halloween, Thanksgiving, Winter, Spring, Summer, Autumn, Star Wars Day, Pokémon, Magic: The Gathering. "Automatic by date" picks the holiday near today, otherwise the season (the fandom themes are never picked automatically). Artwork is drawn as SVG in `themes.js`, except where a theme uses image files from `shared/js/img/<theme>/` (`hatImg`, garland/field items with `img(...)`): the Pokémon theme uses the channel's own cap and ball art there, a random mix of balls per card. Star Wars Day's blade is red, blue or green, picked per card. Preview any overlay with `?demo=…&theme=<id>`.
- **Christmas extras:** present drops (`!open`), bonus on gifts + Top Santa, `!naughtyornice`. In the Themes tab.
  All off until switched on in the dock.
- **Dock and overlays:** they call the engine via Streamer.bot's WebSocket server (`DoAction` with `rsCommand`),
  and the engine answers with `CPH.WebsocketBroadcastJson`.
- **Installer:** edits Streamer.bot's `actions.json` / `settings.json` with Streamer.bot's own
  Newtonsoft.Json while it's closed, so the files round-trip byte for byte. It adds one trigger per
  channel point reward. Re-run setup after creating new rewards.

## How Discord works

- **The bot:** Discord only lets programs read channels, see joins and post through a bot account you own
  (personal-account "self-bots" break Discord's rules). The installer's **Set up bot...** walks through making one
  in Discord's developer portal: name it, switch on *Server Members Intent* and *Message Content Intent*, copy the
  token, and invite it with the link the installer builds (view channels, read history, send messages, embed links,
  attach files, send in threads). The same guide is in the dock's Settings tab. One bot can serve several PCs.
- **The token** is stored only in `<Streamer.bot>\data\stream-discord\token.bin`, encrypted with Windows DPAPI for
  the current Windows user. It is never in the repo, the release, config files, logs or broadcasts. Uninstall deletes it.
- **Engine:** the "Stream Tools Discord" action (its own blocking queue, no triggers). It starts when the dock or an
  overlay first calls it, then keeps one gateway connection (reconnects and resumes by itself, waits out rate limits).
  Only one copy ever runs: a newer copy retires an older one through the AppDomain. Commands come in as `DoAction`
  with `rsCommand`; answers go out with `CPH.WebsocketBroadcastJson` (`source: "stream-discord"`).
- **Browsing:** the dock's Channels tab shows the channels picked in Settings (up to 12), 50 messages a page, live
  new/edited/deleted messages, pictures, link previews and Discord formatting (`js/markdown.js`, DOM only, never HTML).
  Links are copied on click, not opened.
- **On air:** only the dock's buttons change what's on stream. Every Show button (post, picture, enlarged view, queue)
  turns into **Hide** while its item is on air; click it again to take it off. **Show** fetches the message fresh from Discord (it must
  still exist, and picture links are renewed; they expire after about a day). Deleted in Discord = taken off stream
  and out of the queue automatically. Edited while on air = the stream keeps the version that was picked; the dock
  offers "Show new version". On-air and the queue live in the engine (`queue.json`), so reloading a page changes nothing.
- **Overlays:** `overlay.html` ("Discord Featured Content": full post, message only, picture only, picture + name;
  dark/light/glass, accent, text size, position; spoilers hidden) and `alerts.html` ("Discord Join Alerts"). Both are
  see-through when idle. Preview with `?demo=post|card|image|imageName&bg=1` and `alerts.html?demo=join&bg=1`.
- **Joins:** `joins.json`. The first time the engine reads a server's member list, everyone already there is filed as
  history. After that, each new member is *pending* until approved (**Show on stream**) or dismissed (a shown alert's
  button turns into **Hide**; the engine also ends it after `JoinSeconds`, since browsers can slow a background page's timers), including people
  who joined while Streamer.bot was off (found by comparing the member list on the next connect). Nothing goes on
  stream by itself. Discord has no "follow" event for servers; announcement-channel follows can't be seen by bots.
- **Posting:** Compose tab or ↩ Reply on any message. Posts appear as the bot. Pictures/files go to the engine in
  512 KB pieces (`upload`), then `send` (per-message limit from the server's boost level: 10/50/100 MB). A nonce per
  draft makes Discord ignore a second copy. Mentions don't notify anyone unless "Let @mentions notify people" is ticked.
- **Settings:** `settings.json` (server, tabs, overlay look). Dock-only preferences (notices, sound, mute, draft) are
  kept by the dock itself.
