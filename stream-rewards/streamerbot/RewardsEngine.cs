// =============================================================================
//  Stream Rewards Engine (BaldCoin) for Streamer.bot 1.0+
//  Installed and updated by the Stream Tools setup wizard. Do not edit inside
//  Streamer.bot: changes are overwritten on update. Edit the repo copy instead.
//
//  Earn rules, data storage and chat commands for the viewer rewards system.
//  Every earned point adds both XP (lifetime, drives level + leaderboard) and
//  coins (spendable). Data lives in <Streamer.bot>\data\stream-rewards\.
//
//  Runs in its own blocking queue, so events are processed one at a time.
// =============================================================================
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Streamer.bot.Common.Events;

public class CPHInline
{
    public const string EngineVersion = "1.5.0";
    public const string WsSource = "stream-rewards";

    // ------------------------------------------------------------------ models

    public class RewardSettings
    {
        public string CurrencyName = "BaldCoin";
        public bool ReplyInChat = true;
        public bool ReplyAsBot = true;
        public bool EarnWhileOffline = false;
        public bool IncludeBroadcaster = false;

        // Chat: first message 5, then 4, 3, 2, 1 for each message sent less than
        // ChatResetSeconds after the previous one; a quiet gap resets it to 5.
        public int ChatPointsMax = 5;
        public int ChatPointsMin = 1;
        public int ChatResetSeconds = 30;
        public int FirstChatBonus = 25;

        public int WatchPoints = 10;
        public int WatchMinutes = 5;

        public double PointsPerBit = 1.0;
        public int SubPrime = 500;
        public int SubTier1 = 500;
        public int SubTier2 = 1000;
        public int SubTier3 = 2500;
        public int GiftRecipientPoints = 100;
        public double RedemptionPercent = 10.0;

        public int StatsCooldownSeconds = 10;
        public int LeaderboardCooldownSeconds = 30;
        public int LeaderboardChatSize = 5;

        // Which things the bot says in chat (answers to commands always come through)
        public bool ChatGifts = true;
        public bool ChatPurchases = true;
        public bool ChatSupport = true;
        public int ChatSupportMin = 100; // coins earned

        // Chat commands, so they can be renamed if Streamer.bot already uses one.
        // Several words for the same thing are separated by spaces; the first is the one the bot mentions.
        public string CmdStats = "!baldcoin !bald !stats";
        public string CmdLeaderboard = "!leaderboard";
        public string CmdAdd = "!addpoints";
        public string CmdRemove = "!removepoints";
        public string CmdGift = "!gift";
        public string CmdShop = "!shop";
        public string CmdBuy = "!buy";
        public string CmdOpen = "!open";
        public string CmdNice = "!naughtyornice";
        public string CmdHelp = "!help !cmds";
        // !commands lists BaldCoin's commands, then (if on) this PC's Streamer.bot commands that everyone can use,
        // then the ones subs can use. Mod-only commands and commands for named people are never listed.
        public bool HelpListOthers = true;
        public bool HelpListSubs = true;
        public List<string> HelpHidden = new List<string>();  // commands to leave out of the list
        public List<string> OwnTakeOver = new List<string>();  // Streamer.bot commands switched off so only BaldCoin answers
        public List<string> OwnClashOk = new List<string>();   // Streamer.bot commands that may answer as well

        // Levels: reaching MaxLevel takes MaxLevelXp in all. Level 2 costs FirstLevelXp, and every level
        // after costs the same bit more than the one before (worked out from the two). Set from the dock's
        // calculator, which also keeps what it was planned for (Plan*), e.g. 9 streams of ~415 XP = 3,700.
        public long MaxLevelXp = 3700;
        public int FirstLevelXp = 20;
        public double PlanStreamHours = 2;
        public int PlanMessages = 30;
        public int PlanStreams = 9;
        public int LevelXpStep = 70;    // unused since 1.3.0 (the old curve), kept so older settings still load

        // Seasons: the level above is the season level, from XP earned this season. Starting a new season
        // (from the dock) saves everyone's result and sets season XP back to 0. Coins and lifetime XP stay.
        public int SeasonWeeks = 12;    // only for showing "week 3 of 12"; seasons start when the dock says so
        // Shine: from all XP ever earned, never reset. Shine P takes ShineFirstXp * P + ShineGrowthXp * P(P-1)/2,
        // so each one costs a little more than the one before. Every ShineDiscountEvery shine levels add 1% off
        // in the shop, up to ShineDiscountMax, on top of the season rank's discount.
        public int ShineFirstXp = 500;
        public int ShineGrowthXp = 25;
        public int ShineDiscountEvery = 10;
        public int ShineDiscountMax = 10;
        public bool LevelUpAlerts = true;
        public bool LevelUpChat = true;
        public int LevelUpMinLevel = 3;
        public string LevelUpActionId = "";
        // Levels stop here. Colors come in five equal bands below it (like loot rarity), and the top level is Mythic.
        public int MaxLevel = 100;
        // A rank's Discount is added to the ones before it: someone at level 50 gets the sum of every rank up to 50.
        // RanksVersion: 2 = discounts add up (1.3.0). Missing in older settings.json, which are upgraded on load.
        public int? RanksVersion;
        public List<Rank> Ranks = DefaultRanks();

        // Viewers giving each other coins. XP never moves, so levels can't be bought.
        public bool GiftEnabled = true;
        public int GiftMin = 1;
        public int GiftCooldownSeconds = 5;

        // Shop: spend coins to run Streamer.bot actions.
        public bool ShopEnabled = true;
        public bool ShopOnlyWhileLive = true;
        public List<ShopItem> Shop = new List<ShopItem>();

        // Theme pack on the overlays: "none", "auto" (by date) or a theme id from shared/js/themes.js.
        // Missing in 1.3.1 and older settings.json: taken from ChristmasLook on load.
        public string Theme;
        // Christmas (everything off until switched on in the dock). ChristmasLook only mirrors Theme now.
        public bool ChristmasLook = false;
        public bool PresentsEnabled = false;
        public int PresentEveryMinutes = 15;
        public int PresentOpenSeconds = 60;
        public int PresentMin = 20;
        public int PresentMax = 100;
        public int PresentJackpot = 500;
        public double PresentJackpotPercent = 5;
        public bool GivingEnabled = false;
        public int GivingBonusPercent = 25;
        public int GivingBonusLimit = 250;
        public bool NiceEnabled = false;
        public int NiceReward = 25;
        public int NicePercent = 75;
        public List<string> NiceLines = new List<string> {
            "{name} is on the NICE list! Santa checked it twice.",
            "{name} is NICE. Santa says the cookies were excellent.",
            "{name} is NICE! The reindeer voted unanimously.",
            "{name} is NICE. Even the Elf on the Shelf had nothing to report.",
        };
        public List<string> NaughtyLines = new List<string> {
            "{name} is NAUGHTY. Santa saw what happened to the last cookie.",
            "{name} is NAUGHTY. Coal prices are looking good this year, though.",
            "{name} is NAUGHTY, but there's still time to share some {currency}.",
            "{name} is NAUGHTY. The elves have a whole folder.",
        };

        public List<string> IgnoredUsers = new List<string> {
            "streamelements", "nightbot", "moobot", "streamlabs", "fossabot", "wizebot",
            "sery_bot", "soundalerts", "kofistreambot", "streamerbot", "commanderroot", "blerp"
        };
    }

    public static List<Rank> DefaultRanks()
    {
        string[] names = {
            "Full Mop", "Bed Head", "Hat Hair", "First Grey",                  // Common
            "Widow's Peak", "Receding Line", "Thinning Out", "Combover",       // Uncommon
            "Sunroof", "Monk's Patch", "Horseshoe", "The Big Shave",           // Rare
            "Peach Fuzz", "Shiny Dome", "Cue Ball", "Chrome Dome",             // Epic
            "Glare Hazard", "Solar Panel", "Mirror Finish", "Bald Eagle",      // Legendary
            "Grand Baldmaster",                                                // Mythic
        };
        var list = new List<Rank>();
        for (int i = 0; i < names.Length; i++)
            list.Add(new Rank { Level = i == 0 ? 1 : i * 5, Name = names[i], Discount = i == 0 ? 0 : i == names.Length - 1 ? 6 : 1 });
        return list;
    }

    // Loot-rarity bands. Index 5 (Mythic) is only the top level; its color is the fallback for a rainbow.
    public static readonly string[] RarityNames = { "Common", "Uncommon", "Rare", "Epic", "Legendary", "Mythic" };
    public static readonly string[] RarityColors = { "#ECEFF1", "#43A047", "#1E88E5", "#8E24AA", "#FB8C00", "#E040FB" };

    public class Rank
    {
        public int Level = 1;
        public string Name = "";
        public string Color = "";        // unused since 1.3.0: the color comes from the level's rarity
        public int Discount;            // percent off in the shop
        public string ActionId = "";    // Streamer.bot action to run when someone reaches it
    }

    public class ShopItem
    {
        public string Id;
        public string Word = "";        // what viewers type, without the "!"
        public string Name = "";
        public string ActionId = "";
        public long Price = 100;
        public int MinLevel = 1;
        public int Cooldown = 30;       // seconds, for everyone
        public int UserCooldown;        // seconds, per viewer
        public bool Enabled = true;
        public bool Direct = true;      // "!word" works; otherwise only "!buy word"
        public bool ModsFree = true;
        public List<string> TakeOver = new List<string>(); // Streamer.bot commands switched off while this is in the shop
    }

    public class TakenCommand { public string Id; public string Name; }

    private class Present
    {
        public string Id;
        public DateTime EndsUtc;
        public Dictionary<string, long> Opened = new Dictionary<string, long>();
    }

    private class LevelUp { public Viewer V; public int From; public int FromShine; }

    // One viewer's result in a finished season, kept forever.
    public class SeasonResult
    {
        public int Season;
        public int Level;
        public long Xp;
        public int Place;
    }

    public class Viewer
    {
        public string Key;          // "twitch:<userId>"
        public string Platform = "twitch";
        public string UserId;
        public string Login;
        public string Name;
        public string Avatar;
        public DateTime AvatarCheckedUtc;
        public long Xp;             // lifetime: all XP ever earned (shine + all-time leaderboard)
        public long SeasonXp;       // this season: season level + season leaderboard
        public List<SeasonResult> Seasons = new List<SeasonResult>();
        public long Coins;
        public long Messages;
        public long WatchSeconds;
        public long Bits;
        public long Subs;
        public long GiftsGiven;
        public long Redemptions;
        public DateTime FirstSeenUtc;
        public DateTime LastSeenUtc;
        // chat streak + per-stream state
        public DateTime LastChatUtc;
        public int ChatStep;
        public string LastSession;
        // watch-time accounting
        public long WatchBankSeconds;
        public DateTime LastPresentUtc;
        // gifting and shop
        public long Given;
        public long Received;
        public long Spent;
        public string GiveSession;
        public long GivenSession;
        public long GiveBonusSession;
        public string NiceSession;
    }

    public class EngineState
    {
        public bool Live;
        public DateTime LastOnlineUtc;
        public DateTime LastOfflineUtc;
        public string SessionId;
        public int Season;
        public DateTime SeasonStartUtc;
    }

    public class StoreFile
    {
        public int Version = 2;     // 2: seasons (1.3.0)
        public EngineState State = new EngineState();
        public Dictionary<string, Viewer> Viewers = new Dictionary<string, Viewer>();
    }

    // ------------------------------------------------------------------- state

    private readonly object gate = new object();
    private static readonly JsonSerializerSettings JsonOpts = new JsonSerializerSettings
    {
        ObjectCreationHandling = ObjectCreationHandling.Replace,
        DateTimeZoneHandling = DateTimeZoneHandling.Utc,
        NullValueHandling = NullValueHandling.Ignore,
    };

    private string dataDir;
    private StoreFile store;
    private RewardSettings settings;
    private bool dirty;
    private bool boardDirty;
    private DateTime lastSaveUtc = DateTime.MinValue;
    private Timer flushTimer;
    private readonly Dictionary<string, DateTime> cooldowns = new Dictionary<string, DateTime>();
    private string broadcasterId;
    private string botId;
    private Task<bool> obsCheck;
    private DateTime obsCheckedUtc = DateTime.MinValue;
    private bool obsStreaming;
    private readonly Random random = new Random();
    private readonly List<LevelUp> levelUps = new List<LevelUp>();
    private Present present;
    private DateTime nextPresentUtc = DateTime.MinValue;
    private DateTime presentCheckUtc = DateTime.MinValue;
    private Dictionary<string, ShopItem> shopWords = new Dictionary<string, ShopItem>();
    private bool takeoversDone;
    private DateTime takeoverRetryUtc = DateTime.MinValue;
    private int ticks;

    // --------------------------------------------------------------- lifecycle

    public void Init()
    {
        // If loading fails, Execute tries again and tells the dock why.
        try { lock (gate) { EnsureLoaded(); } }
        catch (Exception ex) { CPH.LogError("[StreamRewards] could not load: " + ex); }
        flushTimer = new Timer(_ => Tick(), null, 1000, 1000);
    }

    public void Dispose()
    {
        if (flushTimer != null) flushTimer.Dispose();
        lock (gate) { if (store != null) Flush(true); }
    }

    public bool Execute()
    {
        try
        {
            lock (gate)
            {
                EnsureLoaded();
                string api = Arg("rsCommand");
                if (!string.IsNullOrEmpty(api)) HandleApi(api);
                else Dispatch(ResolveEventType());
                FinishLevelUps();
            }
        }
        catch (Exception ex)
        {
            CPH.LogError("[StreamRewards] " + ex);
            string requestId = Arg("rsRequestId");
            if (!string.IsNullOrEmpty(requestId)) Broadcast("error", JToken.FromObject("The rewards engine hit an error: " + ex.Message), requestId);
        }
        return true;
    }

    // Once a second. An exception on a timer thread would take Streamer.bot down, so nothing gets out.
    private void Tick()
    {
        if (!Monitor.TryEnter(gate)) return; // busy with an event; try again next second
        try
        {
            if (store == null) return;
            if (!takeoversDone && DateTime.UtcNow >= takeoverRetryUtc) ApplyTakeovers();
            PresentTick();
            if (++ticks % 3 == 0) Flush(false);
        }
        catch (Exception ex) { CPH.LogError("[StreamRewards] timer: " + ex); }
        finally { Monitor.Exit(gate); }
    }

    private EventType ResolveEventType()
    {
        string sim = Arg("rsSimulate");
        if (!string.IsNullOrEmpty(sim))
        {
            EventType t;
            if (Enum.TryParse(sim, true, out t)) return t;
        }
        return CPH.GetEventType();
    }

    private void Dispatch(EventType type)
    {
        switch (type)
        {
            case EventType.TwitchChatMessage: OnChat(); break;
            case EventType.TwitchCheer: OnCheer(); break;
            case EventType.TwitchSub: OnSub("sub"); break;
            case EventType.TwitchReSub: OnSub("resub"); break;
            case EventType.TwitchGiftSub: OnGiftSub(); break;
            case EventType.TwitchGiftBomb: OnGiftBomb(); break;
            case EventType.TwitchRewardRedemption: OnRedemption(); break;
            case EventType.TwitchPresentViewers: OnPresentViewers(); break;
            case EventType.TwitchStreamOnline: OnOnline(); break;
            case EventType.TwitchStreamOffline: OnOffline(); break;
        }
    }

    // ------------------------------------------------------------------ events

    private void OnChat()
    {
        string userId = Arg("userId");
        string login = Arg("userName");
        string name = Arg("user") ?? login;
        string message = (Arg("message") ?? Arg("rawInput") ?? "").Trim();
        string msgId = Arg("msgId");
        if (string.IsNullOrEmpty(userId)) return;

        if (message.StartsWith("!"))
        {
            HandleChatCommand(userId, login, name, message, msgId);
            return; // commands never earn
        }
        if (IsIgnored(userId, login) || !CanEarn()) return;

        Viewer v = GetViewer(userId, login, name);
        DateTime now = DateTime.UtcNow;
        v.Messages++;

        // per-stream first chat bonus
        string session = CurrentSession();
        if (settings.FirstChatBonus > 0 && v.LastSession != session)
        {
            v.LastSession = session;
            Award(v, settings.FirstChatBonus, "first chat this stream");
        }

        // diminishing chat points: reset after a quiet gap
        double gap = (now - v.LastChatUtc).TotalSeconds;
        if (v.LastChatUtc == DateTime.MinValue || gap >= settings.ChatResetSeconds) v.ChatStep = 0;
        else v.ChatStep++;
        v.LastChatUtc = now;
        int pts = Math.Max(settings.ChatPointsMin, settings.ChatPointsMax - v.ChatStep);
        Award(v, pts, "chat");
    }

    private void OnCheer()
    {
        if (ArgBool("isAnonymous")) return;
        string userId = Arg("userId");
        if (string.IsNullOrEmpty(userId) || IsIgnored(userId, Arg("userName"))) return;
        long bits = ArgLong("bits");
        if (bits <= 0) return;
        Viewer v = GetViewer(userId, Arg("userName"), Arg("user"));
        v.Bits += bits;
        long coins = (long)Math.Round(bits * settings.PointsPerBit);
        Award(v, coins, "cheered " + bits + " bits");
        Thank(v, "cheered " + Fmt(bits) + (bits == 1 ? " bit" : " bits"), coins);
    }

    private void OnSub(string kind)
    {
        string userId = Arg("userId");
        if (string.IsNullOrEmpty(userId) || IsIgnored(userId, Arg("userName"))) return;
        Viewer v = GetViewer(userId, Arg("userName"), Arg("user"));
        v.Subs++;
        Award(v, SubValue(Arg("tier")), kind + " (" + TierLabel(Arg("tier")) + ")");
        Thank(v, (kind == "resub" ? "resubscribed (" : "subscribed (") + TierLabel(Arg("tier")) + ")", SubValue(Arg("tier")));
    }

    private void OnGiftSub()
    {
        int value = SubValue(Arg("tier"));
        // With Streamer.bot's "ignore gift subs from gift bombs" off, each bomb
        // gift also arrives here; the gifter is paid by OnGiftBomb instead.
        bool fromBomb = ArgBool("fromGiftBomb") || ArgBool("fromSubBomb");
        string gifterId = Arg("userId");
        if (!fromBomb && !ArgBool("anonymous") && !string.IsNullOrEmpty(gifterId) && !IsIgnored(gifterId, Arg("userName")))
        {
            Viewer g = GetViewer(gifterId, Arg("userName"), Arg("user"));
            g.GiftsGiven++;
            Award(g, value, "gifted a sub to " + (Arg("recipientUser") ?? "someone"));
            bool also = settings.GiftRecipientPoints > 0 && !string.IsNullOrEmpty(Arg("recipientUserId"));
            Thank(g, "gifted a sub to @" + (Arg("recipientUser") ?? "someone"), value, also ? " " + Arg("recipientUser") + " gets " + Fmt(settings.GiftRecipientPoints) + " too." : "");
        }
        string rid = Arg("recipientUserId");
        if (settings.GiftRecipientPoints > 0 && !string.IsNullOrEmpty(rid))
        {
            Viewer r = GetViewer(rid, Arg("recipientUserName") ?? Arg("recipientUser"), Arg("recipientUser"));
            Award(r, settings.GiftRecipientPoints, "received a gift sub");
        }
    }

    private void OnGiftBomb()
    {
        if (ArgBool("anonymous")) return;
        string userId = Arg("userId");
        if (string.IsNullOrEmpty(userId) || IsIgnored(userId, Arg("userName"))) return;
        long gifts = ArgLong("gifts");
        if (gifts <= 0) return;
        Viewer g = GetViewer(userId, Arg("userName"), Arg("user"));
        g.GiftsGiven += gifts;
        Award(g, gifts * SubValue(Arg("tier")), "gifted " + gifts + " subs");
        Thank(g, "gifted " + Fmt(gifts) + (gifts == 1 ? " sub" : " subs"), gifts * SubValue(Arg("tier")), settings.GiftRecipientPoints > 0 ? " Everyone who got one gets " + Fmt(settings.GiftRecipientPoints) + " too." : "");
    }

    private void OnRedemption()
    {
        string userId = Arg("userId");
        if (string.IsNullOrEmpty(userId) || IsIgnored(userId, Arg("userName"))) return;
        long cost = ArgLong("rewardCost");
        long pts = (long)Math.Floor(cost * settings.RedemptionPercent / 100.0);
        if (pts <= 0) return;
        Viewer v = GetViewer(userId, Arg("userName"), Arg("user"));
        v.Redemptions++;
        Award(v, pts, "redeemed " + (Arg("rewardName") ?? "a reward"));
    }

    private void OnPresentViewers()
    {
        object raw;
        if (!args.TryGetValue("users", out raw) || raw == null) return;
        if (args.ContainsKey("isLive") && !ArgBool("isLive") && !settings.EarnWhileOffline) return;
        if (!CanEarn() && !ArgBool("isLive")) return;

        DateTime now = DateTime.UtcNow;
        int step = Math.Max(60, settings.WatchMinutes * 60);
        // Real events pass a list of dictionaries; DoAction/WebSocket tests pass JSON text.
        JArray users;
        try { users = raw is string ? JArray.Parse((string)raw) : JArray.FromObject(raw); }
        catch (Exception ex) { CPH.LogWarn("[StreamRewards] unreadable present viewers list: " + ex.Message); return; }
        foreach (JObject u in users.OfType<JObject>())
        {
            string id = Str(u, "id", "userId");
            string login = Str(u, "login", "userName", "userLogin");
            string name = Str(u, "display", "displayName", "userName", "login");
            if (string.IsNullOrEmpty(id) || IsIgnored(id, login)) continue;

            Viewer v = GetViewer(id, login, name);
            // Credit the time since we last saw them, if they've been here
            // continuously (missing for more than 20 minutes = a new visit).
            if (v.LastPresentUtc != DateTime.MinValue)
            {
                double since = (now - v.LastPresentUtc).TotalSeconds;
                if (since > 0 && since <= 1200)
                {
                    v.WatchSeconds += (long)since;
                    v.WatchBankSeconds += (long)since;
                }
            }
            v.LastPresentUtc = now;
            while (v.WatchBankSeconds >= step)
            {
                v.WatchBankSeconds -= step;
                Award(v, settings.WatchPoints, "watching", false);
            }
        }
        dirty = true;
    }

    private void OnOnline()
    {
        store.State.Live = true;
        store.State.LastOnlineUtc = DateTime.UtcNow;
        store.State.SessionId = "s" + DateTime.UtcNow.ToString("yyyyMMddHHmmss");
        dirty = true;
        Broadcast("status", StatusObject());
    }

    private void OnOffline()
    {
        if (settings.GivingEnabled) AnnounceTopSanta();
        store.State.Live = false;
        store.State.LastOfflineUtc = DateTime.UtcNow;
        dirty = true;
        Flush(true);
        Broadcast("status", StatusObject());
    }

    // ----------------------------------------------------------- chat commands

    private void HandleChatCommand(string userId, string login, string name, string message, string msgId)
    {
        string[] parts = message.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
        string cmd = parts[0].ToLowerInvariant();
        bool isMod = ArgBool("isModerator") || userId == BroadcasterId() || (Arg("userType") ?? "") == "broadcaster";

        if (Is(cmd, settings.CmdStats))
        {
            if (OnCooldown("stats:" + userId, settings.StatsCooldownSeconds)) return;
            Viewer target = parts.Length > 1 ? FindViewer(parts[1]) : FindViewer(login);
            if (target == null)
            {
                Reply(parts.Length > 1
                    ? "I don't have any " + settings.CurrencyName + " records for " + parts[1].TrimStart('@') + " yet."
                    : "@" + name + " you don't have any " + settings.CurrencyName + " yet. Chat and hang out to earn some!", msgId);
                return;
            }
            Reply(StatsText(target), msgId);
        }
        else if (Is(cmd, settings.CmdLeaderboard))
        {
            // "!leaderboard all" for the all-time one
            bool allTime = parts.Length > 1 && Words("all alltime all-time lifetime shine").Contains(parts[1].ToLowerInvariant());
            if (OnCooldown("leaderboard" + (allTime ? ":all" : ""), settings.LeaderboardCooldownSeconds)) return;
            var top = Ranked(allTime).Take(Math.Max(1, settings.LeaderboardChatSize)).ToList();
            if (top.Count == 0) { Reply(allTime ? "Nobody has earned " + settings.CurrencyName + " yet!" : "Nobody has earned XP this season yet!", msgId); return; }
            var sb = new StringBuilder(allTime ? "All-time leaderboard: " : "Season " + store.State.Season + " leaderboard: ");
            for (int i = 0; i < top.Count; i++)
            {
                if (i > 0) sb.Append(" | ");
                sb.Append(i + 1).Append(". ").Append(top[i].Name).Append(allTime ? " (Shine " + ShineOf(top[i]) : " (Lv " + LevelOf(top[i])).Append(", ").Append(Fmt(allTime ? top[i].Xp : top[i].SeasonXp)).Append(" XP)");
            }
            Reply(sb.ToString(), msgId);
        }
        else if (Is(cmd, settings.CmdAdd) || Is(cmd, settings.CmdRemove))
        {
            if (!isMod) return;
            long amount;
            if (parts.Length < 3 || !long.TryParse(parts[2].Replace(",", ""), out amount) || amount <= 0)
            {
                Reply("Usage: " + cmd + " @user amount", msgId);
                return;
            }
            Viewer target = FindViewer(parts[1]);
            if (target == null) { Reply("I don't know " + parts[1].TrimStart('@') + " yet. They need to chat first.", msgId); return; }
            long delta = Is(cmd, settings.CmdAdd) ? amount : -amount;
            Adjust(target, delta, delta, cmd + " by " + name);
            Reply("@" + target.Name + " now has " + Fmt(target.Coins) + " " + settings.CurrencyName + " (" + (delta > 0 ? "+" : "") + Fmt(delta) + ").", msgId);
        }
        else if (settings.GiftEnabled && Is(cmd, settings.CmdGift)) GiftCoins(userId, login, name, parts, msgId);
        else if (settings.ShopEnabled && Is(cmd, settings.CmdShop)) ListShop(userId, login, name, parts, msgId);
        else if (settings.ShopEnabled && Is(cmd, settings.CmdBuy))
        {
            ShopItem item = parts.Length > 1 ? FindItem(parts[1].TrimStart('!'), false) : null;
            if (item != null) Buy(item, userId, login, name, string.Join(" ", parts.Skip(2)), isMod, msgId);
            else if (!OnCooldown("buyhelp:" + userId, 10)) Reply("Type " + Main(settings.CmdShop) + " to see what you can get, then " + Main(settings.CmdBuy) + " and its name.", msgId);
        }
        else if (Is(cmd, settings.CmdOpen) && (present != null || settings.PresentsEnabled)) OpenPresent(userId, login, name, msgId);
        else if (settings.NiceEnabled && Is(cmd, settings.CmdNice)) NaughtyOrNice(userId, login, name, parts, msgId);
        else if (Is(cmd, settings.CmdHelp))
        {
            int page = 1;
            if (parts.Length > 1) int.TryParse(parts[1], out page);
            if (OnCooldown("help:" + userId + ":" + page, 15) || OnCooldown("help:" + page, 3)) return;
            var pages = HelpPages();
            page = Math.Max(1, Math.Min(pages.Count, page));
            Reply(pages[page - 1], msgId);
        }
        else if (settings.ShopEnabled)
        {
            ShopItem item = FindItem(cmd.Substring(1), true);
            if (item != null) Buy(item, userId, login, name, string.Join(" ", parts.Skip(1)), isMod, msgId);
        }
    }

    private static bool Is(string cmd, string names) { return Words(names).Contains(cmd.ToLowerInvariant()); }

    // ---- !commands: built from what's switched on, so it never goes out of date ----------------------
    private class SbCommand { public string Word; public bool Everyone; public bool Subs; }
    private List<SbCommand> sbCommands;
    private DateTime sbCommandsUtc;

    // Streamer.bot's command list with who may use each one. CPH.GetCommands() doesn't say, so this reads
    // data\commands.json (read only), at most once a minute.
    private List<SbCommand> StreamerbotCommands()
    {
        if (sbCommands != null && (DateTime.UtcNow - sbCommandsUtc).TotalSeconds < 60) return sbCommands;
        var list = new List<SbCommand>();
        try
        {
            string file = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data", "commands.json");
            string text;
            using (var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var rd = new StreamReader(fs)) text = rd.ReadToEnd();
            foreach (JObject c in (JArray)JObject.Parse(text)["commands"])
            {
                if (!(bool?)c["enabled"] ?? true) continue;
                if (((int?)c["mode"] ?? 0) != 0 || ((int?)c["grantType"] ?? 0) != 0) continue; // regex / deny-list commands
                string word = ((string)c["command"] ?? "").Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries).Select(x => x.Trim()).FirstOrDefault() ?? "";
                if (!word.StartsWith("!") || word.Length < 2 || word.Contains(" ")) continue;
                var groups = ((JArray)c["permittedGroups"] ?? new JArray()).Select(x => (string)x ?? "").ToList();
                bool users = ((JArray)c["permittedUsers"] ?? new JArray()).Count > 0;
                list.Add(new SbCommand
                {
                    Word = word.ToLowerInvariant(),
                    Everyone = groups.Count == 0 && !users,
                    Subs = groups.Any(g => g.IndexOf("subscriber", StringComparison.OrdinalIgnoreCase) >= 0),
                });
            }
        }
        catch (Exception ex) { CPH.LogWarn("[StreamRewards] !commands couldn't read Streamer.bot's commands: " + ex.Message); }
        sbCommands = list;
        sbCommandsUtc = DateTime.UtcNow;
        return list;
    }

    // The reply, split into chat-sized pages ("!commands 2" for the next).
    private List<string> HelpPages()
    {
        var items = new List<string>
        {
            Main(settings.CmdStats) + " your " + settings.CurrencyName + ", level & stats",
            Main(settings.CmdLeaderboard) + " (add \"all\" for all-time)",
        };
        if (settings.GiftEnabled) items.Add(Main(settings.CmdGift) + " @name amount");
        if (settings.ShopEnabled) items.Add(Main(settings.CmdShop) + " to spend " + settings.CurrencyName);
        if (settings.PresentsEnabled) items.Add(Main(settings.CmdOpen) + " when a present drops");
        if (settings.NiceEnabled) items.Add(Main(settings.CmdNice));

        var own = new HashSet<string>(typeof(RewardSettings).GetFields().Where(f => f.Name.StartsWith("Cmd")).SelectMany(f => Words((string)f.GetValue(settings))));
        foreach (var i in settings.Shop) own.Add("!" + i.Word);
        var hidden = new HashSet<string>(settings.HelpHidden);
        var others = settings.HelpListOthers ? StreamerbotCommands().Where(c => !own.Contains(c.Word) && !hidden.Contains(c.Word)).ToList() : new List<SbCommand>();
        var everyone = others.Where(c => c.Everyone).Select(c => c.Word).Distinct().OrderBy(w => w).ToList();
        var subs = settings.HelpListSubs ? others.Where(c => c.Subs && !c.Everyone).Select(c => c.Word).Distinct().OrderBy(w => w).ToList() : new List<string>();

        // Sections as words, so a page can break anywhere between two of them.
        var words = new List<string> { "Commands:" };
        words.AddRange(items.Select((x, n) => x + (n < items.Count - 1 ? " \u00B7" : "")));
        if (everyone.Count > 0) { words.Add("| Also:"); words.AddRange(everyone); }
        if (subs.Count > 0) { words.Add("| Subs:"); words.AddRange(subs); }

        const int max = 440; // Twitch allows 500; room for the "more" hint
        var pages = new List<string>();
        var cur = new StringBuilder();
        foreach (string w in words)
        {
            if (cur.Length > 0 && cur.Length + 1 + w.Length > max) { pages.Add(cur.ToString()); cur.Clear(); }
            if (cur.Length > 0) cur.Append(' ');
            cur.Append(w);
        }
        if (cur.Length > 0) pages.Add(cur.ToString());
        for (int i = 0; i < pages.Count - 1; i++) pages[i] += " | more: " + Main(settings.CmdHelp) + " " + (i + 2);
        return pages;
    }
    private static string[] Words(string names) { return (names ?? "").ToLowerInvariant().Split(new[] { ' ', ',' }, StringSplitOptions.RemoveEmptyEntries); }
    private static string Main(string names) { return Words(names).FirstOrDefault() ?? ""; }

    private string StatsText(Viewer v)
    {
        int level = LevelOf(v);
        var ranked = Ranked().ToList();
        int place = ranked.IndexOf(v);
        var parts = new List<string> {
            Fmt(v.Coins) + " " + settings.CurrencyName,
            ("Level " + level + " " + RankFor(level).Name).Trim() + " [" + RarityNames[RarityFor(level)] + "] (" + Fmt(v.SeasonXp) + " XP"
                + (level >= settings.MaxLevel ? ", max level!)" : ", " + Fmt(XpToNext(v.SeasonXp)) + " to level " + (level + 1) + ")"),
        };
        if (place >= 0) parts.Add("#" + (place + 1) + " of " + Fmt(ranked.Count) + " in season " + store.State.Season);
        parts.Add("Shine level " + ShineOf(v) + " (" + Fmt(v.Xp) + " XP all-time)");
        if (v.WatchSeconds >= 60) parts.Add("Watched " + (v.WatchSeconds >= 3600 ? Fmt(v.WatchSeconds / 3600) + "h " : "") + v.WatchSeconds / 60 % 60 + "m");
        if (v.Messages > 0) parts.Add(Fmt(v.Messages) + (v.Messages == 1 ? " message" : " messages"));

        // One more, different each time.
        var fun = new List<string> { "Dome polish: " + Math.Min(100, level * 2) + "%" };
        if (place > 0) fun.Add(Fmt(ranked[place - 1].SeasonXp - v.SeasonXp + 1) + " XP to pass " + ranked[place - 1].Name);
        if (place == 0 && ranked.Count > 1 && v.SeasonXp > ranked[1].SeasonXp) fun.Add("Baldest of them all, " + Fmt(v.SeasonXp - ranked[1].SeasonXp) + " XP ahead of " + ranked[1].Name);
        var best = v.Seasons.OrderByDescending(x => x.Level).ThenBy(x => x.Place).FirstOrDefault();
        if (best != null) fun.Add("Best season: season " + best.Season + ", level " + best.Level + " (#" + best.Place + ")");
        if (v.Seasons.Count(x => x.Level >= settings.MaxLevel) > 0) fun.Add("Reached level " + settings.MaxLevel + " in " + v.Seasons.Count(x => x.Level >= settings.MaxLevel) + " season(s)");
        fun.Add(Fmt(ShineToNext(v.Xp)) + " XP to Shine level " + (ShineOf(v) + 1));
        Rank next = settings.Ranks.FirstOrDefault(x => x.Level > level);
        if (next != null) fun.Add("Next rank: " + next.Name + " at level " + next.Level);
        if (v.Given > 0) fun.Add("Gave " + Fmt(v.Given) + " to other viewers");
        if (v.Received > 0) fun.Add("Got " + Fmt(v.Received) + " from other viewers");
        if (v.Spent > 0) fun.Add("Spent " + Fmt(v.Spent) + " in the shop");
        if (v.Bits > 0) fun.Add("Cheered " + Fmt(v.Bits) + " bits");
        if (v.GiftsGiven > 0) fun.Add("Gifted " + Fmt(v.GiftsGiven) + (v.GiftsGiven == 1 ? " sub" : " subs"));
        if (v.FirstSeenUtc != DateTime.MinValue) fun.Add("Shining here since " + v.FirstSeenUtc.ToLocalTime().ToString("MMM d, yyyy", CultureInfo.InvariantCulture));
        parts.Add(fun[random.Next(fun.Count)]);
        return "@" + v.Name + ": " + string.Join(" | ", parts);
    }

    // "@Bo cheered 500 bits and earned 500 BaldCoin!"
    private void Thank(Viewer v, string did, long earned, string extra = "")
    {
        if (settings.ChatSupport && earned > 0 && earned >= settings.ChatSupportMin)
            Say("@" + v.Name + " " + did + " and earned " + Fmt(earned) + " " + settings.CurrencyName + "!" + extra);
    }

    // ---------------------------------------------------------------- gifting

    private void GiftCoins(string userId, string login, string name, string[] parts, string msgId)
    {
        long amount = 0;
        string to = null;
        foreach (string p in parts.Skip(1))
        {
            long n;
            if (amount == 0 && !p.StartsWith("@") && long.TryParse(p.Replace(",", ""), NumberStyles.Integer, CultureInfo.InvariantCulture, out n) && n != 0) amount = n;
            else if (to == null) to = p;
        }
        if (OnCooldown("gift:" + userId, settings.GiftCooldownSeconds)) return;
        if (to == null || amount <= 0) { Reply("To share " + settings.CurrencyName + ": " + Main(settings.CmdGift) + " @name 100", msgId); return; }
        if (IsIgnored(userId, login)) return;
        if (amount < settings.GiftMin) { Reply("The smallest gift is " + Fmt(settings.GiftMin) + " " + settings.CurrencyName + ".", msgId); return; }
        Viewer from = GetViewer(userId, login, name);
        Viewer target = FindViewer(to);
        if (target == null) { Reply("I don't know " + to.TrimStart('@') + " yet. They need to chat first.", msgId); return; }
        if (target == from) { Reply("Nice try! You can't gift yourself.", msgId); return; }
        if (IsIgnored(target.UserId, target.Login)) { Reply(target.Name + " can't hold " + settings.CurrencyName + ".", msgId); return; }
        if (from.Coins < amount) { Reply("You have " + Fmt(from.Coins) + " " + settings.CurrencyName + ", so you can't gift " + Fmt(amount) + ".", msgId); return; }

        string session = CurrentSession();
        if (from.GiveSession != session) { from.GiveSession = session; from.GivenSession = 0; from.GiveBonusSession = 0; }
        long bonus = 0;
        if (settings.GivingEnabled && CanEarn())
        {
            // Limited per giver, so passing the same coins back and forth isn't a money machine.
            long left = Math.Max(0, settings.GivingBonusLimit - from.GiveBonusSession);
            bonus = Math.Min(left, (long)Math.Floor(Math.Min(amount, 1000000) * Math.Max(0, settings.GivingBonusPercent) / 100.0));
            from.GiveBonusSession += bonus;
        }
        from.Coins -= amount;
        from.Given += amount;
        from.GivenSession += amount;
        target.Coins += amount + bonus;
        target.Received += amount + bonus;
        dirty = true;
        boardDirty = true;
        Log("gift", from.Key, -amount, 0, "gift to " + target.Key);
        Log("gift", target.Key, amount + bonus, 0, "gift from " + from.Key + (bonus > 0 ? " (bonus " + bonus + ")" : ""));
        Flush(true);
        Broadcast("gift", new JObject { ["from"] = ViewerObject(from), ["to"] = ViewerObject(target), ["amount"] = amount, ["bonus"] = bonus, ["festive"] = settings.GivingEnabled });
        if (settings.ChatGifts) Reply("@" + from.Name + " gave @" + target.Name + " " + Fmt(amount) + " " + settings.CurrencyName
            + (bonus > 0 ? ", and Santa added " + Fmt(bonus) : "") + "! " + target.Name + " now has " + Fmt(target.Coins) + ".", msgId);
    }

    // ------------------------------------------------------------------- shop

    private ShopItem FindItem(string word, bool direct)
    {
        word = (word ?? "").ToLowerInvariant();
        if (word == "") return null;
        ShopItem item = settings.Shop.FirstOrDefault(i => i.Enabled && (i.Direct || !direct) && i.Word == word);
        if (item == null) shopWords.TryGetValue(word, out item);
        return item;
    }

    private long PriceFor(ShopItem item, int off)
    {
        return (long)Math.Ceiling(item.Price * (100 - off) / 100.0);
    }

    private void Buy(ShopItem item, string userId, string login, string name, string input, bool isMod, string msgId)
    {
        bool free = userId == BroadcasterId() || (isMod && item.ModsFree);
        if (!free && IsIgnored(userId, login)) return;
        if (settings.ShopOnlyWhileLive && !free && !CanEarn())
        {
            if (!OnCooldown("shopclosed", 30)) Reply("The " + settings.CurrencyName + " shop opens when the stream is live.", msgId);
            return;
        }
        Viewer v = free ? null : GetViewer(userId, login, name);
        int level = v == null ? 0 : LevelOf(v);
        long price = v == null ? 0 : PriceFor(item, DiscountOf(v));
        if (v != null && level < item.MinLevel)
        {
            if (!OnCooldown("no:" + userId, 5)) Reply("@" + name + " " + item.Name + " unlocks at level " + item.MinLevel + ". You're level " + level + ".", msgId);
            return;
        }
        if (v != null)
        {
            int wait = Math.Max(CooldownLeft("item:" + item.Id), CooldownLeft("item:" + item.Id + ":" + userId));
            if (wait > 0)
            {
                if (!OnCooldown("no:" + userId, 5)) Reply("@" + name + " " + item.Name + " is ready again in " + (wait < 90 ? wait + " seconds" : (wait + 59) / 60 + " minutes") + ".", msgId);
                return;
            }
            if (v.Coins < price)
            {
                if (!OnCooldown("no:" + userId, 5)) Reply("@" + name + " " + item.Name + " costs " + Fmt(price) + " " + settings.CurrencyName + ". You have " + Fmt(v.Coins) + ".", msgId);
                return;
            }
        }
        // Run first, then charge: if Streamer.bot can't run it, nobody pays.
        if (!RunShopAction(item, userId, login, name, input, price))
        {
            CPH.LogWarn("[StreamRewards] shop item '" + item.Name + "': its action is missing or switched off");
            if (!OnCooldown("no:" + userId, 5)) Reply("@" + name + " " + item.Name + " isn't working right now, so you weren't charged.", msgId);
            return;
        }
        if (v == null) return;
        v.Coins -= price;
        v.Spent += price;
        dirty = true;
        boardDirty = true;
        if (item.Cooldown > 0) cooldowns["item:" + item.Id] = DateTime.UtcNow.AddSeconds(item.Cooldown);
        if (item.UserCooldown > 0) cooldowns["item:" + item.Id + ":" + userId] = DateTime.UtcNow.AddSeconds(item.UserCooldown);
        Log("spend", v.Key, -price, 0, "bought " + item.Name);
        Flush(true);
        var evt = ViewerObject(v);
        evt["item"] = item.Name;
        evt["price"] = price;
        Broadcast("purchase", evt);
        if (settings.ChatPurchases) Reply("@" + name + " got " + item.Name + " for " + Fmt(price) + " " + settings.CurrencyName + ". " + Fmt(v.Coins) + " left.", msgId);
    }

    // The action sees the same details as if the viewer had used a Streamer.bot command.
    private bool RunShopAction(ShopItem item, string userId, string login, string name, string input, long price)
    {
        CPH.SetArgument("command", "!" + item.Word);
        CPH.SetArgument("rawInput", input);
        string[] words = input.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
        for (int i = 0; i < words.Length && i < 10; i++) CPH.SetArgument("input" + i, words[i]);
        CPH.SetArgument("shopItem", item.Name);
        CPH.SetArgument("shopPrice", price);
        return RunFor(item.ActionId, userId, login, name);
    }

    private bool RunFor(string actionId, string userId, string login, string name)
    {
        Guid id;
        if (!Guid.TryParse(actionId ?? "", out id)) return false;
        var action = CPH.GetActions().FirstOrDefault(a => a.Id == id);
        if (action == null || !action.Enabled) return false;
        CPH.SetArgument("user", name);
        CPH.SetArgument("userName", login);
        CPH.SetArgument("userId", userId);
        return CPH.RunActionById(actionId, false);
    }

    private void ListShop(string userId, string login, string name, string[] parts, string msgId)
    {
        if (OnCooldown("shop:" + userId, 5)) return;
        Viewer v = FindViewer(login);
        int level = v == null ? 1 : LevelOf(v);
        int off = v == null ? 0 : DiscountOf(v);
        var open = settings.Shop.Where(i => i.Enabled && i.MinLevel <= level).OrderBy(i => i.Price).ThenBy(i => i.Word)
            .Select(i => (i.Direct ? "!" + i.Word : Main(settings.CmdBuy) + " " + i.Word) + " " + Fmt(PriceFor(i, off))).ToList();
        ShopItem next = settings.Shop.Where(i => i.Enabled && i.MinLevel > level).OrderBy(i => i.MinLevel).FirstOrDefault();
        if (open.Count == 0 && next == null) { Reply("The shop is empty right now. Save up!", msgId); return; }

        var pages = new List<string>();
        foreach (string s in open)
        {
            if (pages.Count == 0 || pages[pages.Count - 1].Length + s.Length > 330) pages.Add(s);
            else pages[pages.Count - 1] += " | " + s;
        }
        int page = 1;
        if (parts.Length > 1) int.TryParse(parts[1], out page);
        page = Math.Max(1, Math.Min(Math.Max(1, pages.Count), page));
        string text = "Level " + level + " shop" + (pages.Count > 1 ? " (" + page + "/" + pages.Count + ")" : "") + (off > 0 ? ", " + off + "% off" : "") + ": ";
        text += pages.Count > 0 ? pages[page - 1] : "nothing yet";
        if (page < pages.Count) text += " | more: " + Main(settings.CmdShop) + " " + (page + 1);
        else if (next != null) text += " | next unlock at level " + next.MinLevel + ": " + next.Name;
        Reply(text, msgId);
    }

    // Switches off the Streamer.bot commands the shop replaces, and puts back the ones it no longer needs.
    // The list is on disk before anything changes, so they can always be put back (also by the uninstaller).
    private void ApplyTakeovers()
    {
        takeoverRetryUtc = DateTime.UtcNow.AddSeconds(15);
        string file = Path.Combine(dataDir, "taken-commands.json");
        var taken = new List<TakenCommand>();
        if (File.Exists(file)) taken = JsonConvert.DeserializeObject<List<TakenCommand>>(File.ReadAllText(file)) ?? taken;
        var items = settings.ShopEnabled ? settings.Shop.Where(i => i.Enabled && i.Direct).ToList() : new List<ShopItem>();
        var wanted = new HashSet<string>(items.SelectMany(i => i.TakeOver), StringComparer.OrdinalIgnoreCase);
        var commands = CPH.GetCommands();
        // Commands that share a word with one of BaldCoin's own, for as long as they do.
        var mine = new HashSet<string>(typeof(RewardSettings).GetFields().Where(x => x.Name.StartsWith("Cmd")).SelectMany(x => Words((string)x.GetValue(settings))).Select(x => x.Substring(1)));
        foreach (var c in commands.Where(x => settings.OwnTakeOver.Any(id => Same(id, x.Id.ToString())) && CommandWords(x.Commands).Any(mine.Contains))) wanted.Add(c.Id.ToString());
        if (commands.Count == 0 && (wanted.Count > 0 || taken.Count > 0 || settings.OwnTakeOver.Count > 0)) return; // Streamer.bot hasn't loaded them yet

        var off = commands.Where(c => wanted.Contains(c.Id.ToString()) && c.Enabled).ToList();
        foreach (var c in off) if (!taken.Any(x => Same(x.Id, c.Id.ToString()))) taken.Add(new TakenCommand { Id = c.Id.ToString(), Name = c.Name });
        File.WriteAllText(file, JsonConvert.SerializeObject(taken));
        foreach (var c in off) { CPH.DisableCommand(c.Id.ToString()); CPH.LogInfo("[StreamRewards] the shop now handles the command " + c.Name); }
        var back = taken.Where(x => !wanted.Contains(x.Id)).ToList();
        foreach (var x in back)
        {
            if (commands.Any(c => Same(c.Id.ToString(), x.Id))) CPH.EnableCommand(x.Id);
            CPH.LogInfo("[StreamRewards] gave the command " + x.Name + " back to Streamer.bot");
            taken.Remove(x);
        }
        if (back.Count > 0) File.WriteAllText(file, JsonConvert.SerializeObject(taken));

        // Every way the old command could be typed keeps working.
        var words = new Dictionary<string, ShopItem>();
        foreach (var item in items)
            foreach (var c in commands.Where(x => item.TakeOver.Any(id => Same(id, x.Id.ToString()))))
                foreach (string w in CommandWords(c.Commands))
                    if (!words.ContainsKey(w)) words[w] = item;
        shopWords = words;
        takeoversDone = true;
    }

    private static bool Same(string a, string b) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }

    private static IEnumerable<string> CommandWords(IEnumerable<string> lines)
    {
        return (lines ?? new string[0]).SelectMany(l => (l ?? "").Split('\r', '\n')).Select(l => l.Trim().ToLowerInvariant())
            .Where(l => l.Length > 1 && l[0] == '!' && l.IndexOf(' ') < 0).Select(l => l.Substring(1)).Distinct();
    }

    // Everything the dock needs to set up the shop: actions, which commands start them, and who may use those.
    private JObject CatalogObject()
    {
        var starts = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase); // action -> command ids
        var limited = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);      // command -> groups
        string dir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data");
        try
        {
            foreach (JToken a in JObject.Parse(File.ReadAllText(Path.Combine(dir, "actions.json")))["actions"] ?? new JArray())
                starts[(string)a["id"] ?? ""] = (a["triggers"] as JArray ?? new JArray()).Where(x => (int?)x["type"] == 401).Select(x => (string)x["commandId"]).Where(x => x != null).ToList();
            foreach (JToken c in JObject.Parse(File.ReadAllText(Path.Combine(dir, "commands.json")))["commands"] ?? new JArray())
                limited[(string)c["id"] ?? ""] = string.Join(", ", (c["permittedGroups"] as JArray ?? new JArray()).Select(x => (string)x));
        }
        catch (Exception ex) { CPH.LogWarn("[StreamRewards] could not match commands to actions: " + ex.Message); }

        var actions = new JArray();
        foreach (var a in CPH.GetActions().Where(x => !Same(x.Id.ToString(), "b41dc0de-ba1d-4c01-8000-5e7a3e1d0001")).OrderBy(x => x.Group).ThenBy(x => x.Name))
        {
            List<string> ids;
            starts.TryGetValue(a.Id.ToString(), out ids);
            actions.Add(new JObject { ["id"] = a.Id.ToString(), ["name"] = a.Name, ["group"] = a.Group ?? "", ["enabled"] = a.Enabled, ["commands"] = JArray.FromObject(ids ?? new List<string>()) });
        }
        var commands = new JArray();
        foreach (var c in CPH.GetCommands().Where(x => x.Mode == 0))
        {
            var words = CommandWords(c.Commands).ToList();
            if (words.Count == 0) continue;
            string groups;
            limited.TryGetValue(c.Id.ToString(), out groups);
            commands.Add(new JObject { ["id"] = c.Id.ToString(), ["name"] = c.Name, ["enabled"] = c.Enabled, ["words"] = JArray.FromObject(words), ["groups"] = groups ?? "" });
        }
        return new JObject { ["actions"] = actions, ["commands"] = commands };
    }

    // -------------------------------------------------------------- christmas

    private void PresentTick()
    {
        DateTime now = DateTime.UtcNow;
        if (present != null && now >= present.EndsUtc) ClosePresent();
        if (!settings.PresentsEnabled) { nextPresentUtc = DateTime.MinValue; return; }
        if (present != null || now < presentCheckUtc) return;
        presentCheckUtc = now.AddSeconds(5);
        if (!CanEarn()) { nextPresentUtc = DateTime.MinValue; return; }
        if (nextPresentUtc != DateTime.MinValue && now < nextPresentUtc) return;
        bool due = nextPresentUtc != DateTime.MinValue;
        // A little random, so nobody can set a timer for it.
        nextPresentUtc = now.AddMinutes(Math.Max(1, settings.PresentEveryMinutes) * (0.8 + random.NextDouble() * 0.4));
        if (due) DropPresent();
    }

    private void DropPresent()
    {
        int seconds = Math.Max(10, settings.PresentOpenSeconds);
        present = new Present { Id = Guid.NewGuid().ToString("N"), EndsUtc = DateTime.UtcNow.AddSeconds(seconds) };
        Broadcast("present", new JObject { ["id"] = present.Id, ["seconds"] = seconds, ["command"] = Main(settings.CmdOpen) });
        Say("A present just landed! Type " + Main(settings.CmdOpen) + " in the next " + seconds + " seconds to see what's inside.");
    }

    private void OpenPresent(string userId, string login, string name, string msgId)
    {
        if (IsIgnored(userId, login)) return;
        if (present == null || DateTime.UtcNow >= present.EndsUtc)
        {
            if (!OnCooldown("nopresent", 30)) Reply("No presents to open right now. Keep an eye out!", msgId);
            return;
        }
        Viewer v = GetViewer(userId, login, name);
        if (present.Opened.ContainsKey(v.Key)) return;
        bool jackpot = random.NextDouble() * 100 < settings.PresentJackpotPercent;
        int low = Math.Max(1, settings.PresentMin), high = Math.Max(low, settings.PresentMax);
        long amount = jackpot ? Math.Max(1, settings.PresentJackpot) : random.Next(low, high + 1);
        present.Opened[v.Key] = amount;
        Award(v, amount, jackpot ? "opened a present: JACKPOT" : "opened a present");
        var evt = ViewerObject(v);
        evt["id"] = present.Id;
        evt["amount"] = amount;
        evt["jackpot"] = jackpot;
        Broadcast("presentOpened", evt);
        if (jackpot) Say("JACKPOT! @" + v.Name + " unwrapped " + Fmt(amount) + " " + settings.CurrencyName + "!");
    }

    private void ClosePresent()
    {
        Present p = present;
        present = null;
        Viewer best = null;
        if (p.Opened.Count > 0) store.Viewers.TryGetValue(p.Opened.OrderByDescending(x => x.Value).First().Key, out best);
        var evt = new JObject { ["id"] = p.Id, ["count"] = p.Opened.Count, ["total"] = p.Opened.Values.Sum() };
        if (best != null) { evt["best"] = best.Name; evt["bestAmount"] = p.Opened[best.Key]; }
        Broadcast("presentEnd", evt);
        if (best != null) Say("Present opened by " + p.Opened.Count + (p.Opened.Count == 1 ? " viewer" : " viewers") + "! Biggest surprise: @" + best.Name + " with " + Fmt(p.Opened[best.Key]) + " " + settings.CurrencyName + ".");
    }

    // The same answer all stream long: it's a list, after all.
    private void NaughtyOrNice(string userId, string login, string name, string[] parts, string msgId)
    {
        if (OnCooldown("nice:" + userId, 15)) return;
        Viewer about = parts.Length > 1 ? FindViewer(parts[1]) : null;
        if (parts.Length > 1 && about == null) { Reply("Santa doesn't know " + parts[1].TrimStart('@') + " yet.", msgId); return; }
        string aboutId = about == null ? userId : about.UserId;
        string session = CurrentSession();
        uint h = 2166136261;
        foreach (char c in session + aboutId) h = unchecked((h ^ c) * 16777619);
        bool nice = (h >> 4) % 100 < settings.NicePercent;
        List<string> lines = nice ? settings.NiceLines : settings.NaughtyLines;
        string text = lines.Count > 0 ? lines[(int)((h >> 12) % lines.Count)] : "{name} is " + (nice ? "NICE!" : "NAUGHTY!");
        text = text.Replace("{name}", "@" + (about == null ? name : about.Name)).Replace("{currency}", settings.CurrencyName);
        if (nice && aboutId == userId && settings.NiceReward > 0 && !IsIgnored(userId, login) && CanEarn())
        {
            Viewer v = GetViewer(userId, login, name);
            if (v.NiceSession != session)
            {
                v.NiceSession = session;
                Award(v, settings.NiceReward, "on the nice list");
                text += " +" + Fmt(settings.NiceReward) + " " + settings.CurrencyName + ".";
            }
        }
        Reply(text, msgId);
    }

    private bool AnnounceTopSanta()
    {
        foreach (string session in new[] { CurrentSession(), store.State.SessionId })
        {
            Viewer top = store.Viewers.Values.Where(v => v.GivenSession > 0 && v.GiveSession == session).OrderByDescending(v => v.GivenSession).FirstOrDefault();
            if (top == null) continue;
            FillAvatars(new List<Viewer> { top }, 1);
            var evt = ViewerObject(top);
            evt["amount"] = top.GivenSession;
            Broadcast("topSanta", evt);
            Say("Tonight's Top Santa is @" + top.Name + ", who gave away " + Fmt(top.GivenSession) + " " + settings.CurrencyName + "!");
            return true;
        }
        return false;
    }

    // ----------------------------------------------------------------- levels

    private static readonly Rank NoRank = new Rank();
    private Rank RankFor(int level)
    {
        return settings.Ranks.Where(x => x.Level <= level).OrderByDescending(x => x.Level).FirstOrDefault() ?? NoRank;
    }

    // Every rank reached adds its discount. Capped so the shop never gives things away.
    public const int MaxDiscount = 90;
    private int DiscountFor(int level)
    {
        return Math.Min(MaxDiscount, settings.Ranks.Where(x => x.Level <= level).Sum(x => x.Discount));
    }

    private int LevelOf(Viewer v) { return LevelFor(v.SeasonXp); }
    private int ShineOf(Viewer v) { return ShineFor(v.Xp); }

    // Shine P takes ShineFirstXp * P + ShineGrowthXp * P(P-1)/2 lifetime XP (defaults: P1 = 500,
    // P10 = 6,125, P25 = 20,000). Same formula as shineXp() in the dock (shop.js).
    private long ShineXpFor(int p) { return (long)settings.ShineFirstXp * p + (long)settings.ShineGrowthXp * p * (p - 1) / 2; }
    private int ShineFor(long xp)
    {
        int p = 0;
        while (ShineXpFor(p + 1) <= xp) p++;
        return p;
    }
    private long ShineToNext(long xp) { return ShineXpFor(ShineFor(xp) + 1) - xp; }
    private int ShineDiscount(int shine) { return Math.Min(settings.ShineDiscountMax, shine / settings.ShineDiscountEvery); }

    // Season rank discounts plus the shine one, capped.
    private int DiscountOf(Viewer v)
    {
        return Math.Min(MaxDiscount, DiscountFor(LevelOf(v)) + ShineDiscount(ShineOf(v)));
    }

    // 0 Common ... 4 Legendary in equal bands below the top level, 5 Mythic at the top level.
    private int RarityFor(int level)
    {
        int max = settings.MaxLevel;
        if (level >= max) return 5;
        return Math.Max(0, Math.Min(4, (level * 5) / max));
    }

    // 1.2.0 ranks had their own colors and discounts that didn't add up. Untouched defaults become the
    // new list; edited ranks are kept, with each discount turned into what that rank adds on top.
    private static readonly string[] OldDefaultRanks = { "Peach Fuzz", "Buzz Cut", "Thinning Out", "Combover", "Shiny Dome", "Cue Ball", "Grand Baldmaster" };
    private bool UpgradeRanks(RewardSettings s)
    {
        if (s.RanksVersion != null) return false;
        var ranks = (s.Ranks ?? new List<Rank>()).Where(x => x != null).OrderBy(x => x.Level).ToList();
        if (ranks.Select(x => x.Name).SequenceEqual(OldDefaultRanks)) s.Ranks = DefaultRanks();
        else
        {
            int before = 0;
            foreach (var x in ranks) { int total = x.Discount; x.Discount = Math.Max(0, total - before); before = Math.Max(before, total); }
            s.Ranks = ranks;
        }
        s.RanksVersion = 2;
        return true;
    }

    // Ends the current season: everyone's result is kept with them and in seasons\season-N.json, the top 3 are
    // announced, and season XP goes back to 0. Coins, lifetime XP (shine) and stats stay.
    private void StartSeason()
    {
        int season = store.State.Season;
        var standings = Ranked().ToList();
        var archive = new JArray();
        for (int i = 0; i < standings.Count; i++)
        {
            var v = standings[i];
            var r = new SeasonResult { Season = season, Level = LevelOf(v), Xp = v.SeasonXp, Place = i + 1 };
            v.Seasons.RemoveAll(x => x.Season == season);
            v.Seasons.Add(r);
            archive.Add(new JObject { ["place"] = r.Place, ["key"] = v.Key, ["name"] = v.Name, ["level"] = r.Level, ["xp"] = r.Xp, ["rank"] = RankFor(r.Level).Name });
        }
        string dir = Path.Combine(dataDir, "seasons");
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "season-" + season + ".json"), new JObject
        {
            ["season"] = season, ["started"] = store.State.SeasonStartUtc, ["ended"] = DateTime.UtcNow, ["standings"] = archive,
        }.ToString(Formatting.Indented));
        if (standings.Count > 0)
            Say("Season " + season + " is over! " + string.Join(" | ", standings.Take(3).Select((v, i) => "#" + (i + 1) + " " + v.Name + " (Lv " + LevelOf(v) + ")"))
                + ". Season " + (season + 1) + " starts now: everyone is back to level 1. Your " + settings.CurrencyName + " and Shine levels stay!");
        foreach (var v in store.Viewers.Values) v.SeasonXp = 0;
        store.State.Season = season + 1;
        store.State.SeasonStartUtc = DateTime.UtcNow;
        levelUps.Clear();
        dirty = true;
        boardDirty = true;
        Log("season", "", 0, 0, "season " + season + " ended, " + standings.Count + " viewers ranked; season " + (season + 1) + " started");
        Flush(true);
        Broadcast("season", new JObject { ["season"] = store.State.Season, ["ended"] = season });
    }

    // After the event itself is done, because running actions changes its details (user, userName...).
    private void FinishLevelUps()
    {
        if (levelUps.Count == 0) return;
        var list = levelUps.ToList();
        levelUps.Clear();
        var said = new List<string>();
        FillAvatars(list.Select(x => x.V).ToList(), 3);
        foreach (var up in list)
        {
            int shine = ShineOf(up.V);
            if (shine > up.FromShine)
            {
                var pe = ViewerObject(up.V);
                pe["fromShine"] = up.FromShine;
                Broadcast("shineUp", pe);
                if (up.From >= LevelOf(up.V)) said.Add("@" + up.V.Name + " reached Shine level " + shine);
                CPH.SetArgument("shine", shine);
            }
            int level = LevelOf(up.V);
            if (level <= up.From) continue;
            Rank rank = RankFor(level);
            bool newRank = rank != RankFor(up.From);
            bool show = level >= settings.LevelUpMinLevel || newRank;
            var evt = ViewerObject(up.V);
            evt["fromLevel"] = up.From;
            evt["newRank"] = newRank;
            evt["show"] = settings.LevelUpAlerts && show;
            Broadcast("levelUp", evt);
            if (show)
            {
                var unlocked = settings.ShopEnabled ? settings.Shop.Where(i => i.Enabled && i.MinLevel > up.From && i.MinLevel <= level).Select(i => i.Name).ToList() : new List<string>();
                said.Add("@" + up.V.Name + " is now level " + level + (newRank ? ", " + rank.Name : "") + (shine > up.FromShine ? " and Shine level " + shine : "")
                    + (unlocked.Count > 0 ? " (unlocked " + string.Join(", ", unlocked.Take(3)) + (unlocked.Count > 3 ? " and " + (unlocked.Count - 3) + " more" : "") + ")" : ""));
            }
            CPH.SetArgument("level", level);
            CPH.SetArgument("rank", rank.Name);
            if (newRank && rank.ActionId != "") RunFor(rank.ActionId, up.V.UserId, up.V.Login, up.V.Name);
            if (show && settings.LevelUpActionId != "") RunFor(settings.LevelUpActionId, up.V.UserId, up.V.Login, up.V.Name);
        }
        if (settings.LevelUpChat && said.Count > 0) Say("Level up! " + string.Join(" | ", said.Take(4)) + (said.Count > 4 ? " | and " + (said.Count - 4) + " more" : ""));
    }

    // -------------------------------------------------------------- dock API
    // DoAction("Stream Rewards Engine", { rsCommand, rsRequestId, ... }) ->
    // reply via WebsocketBroadcastJson { source:"stream-rewards", type, requestId, data }

    private void HandleApi(string command)
    {
        string requestId = Arg("rsRequestId") ?? "";
        switch (command)
        {
            case "status":
                Broadcast("status", StatusObject(), requestId);
                break;
            case "leaderboard":
                {
                    int limit = (int)Math.Max(1, Math.Min(100, ArgLong("rsLimit", 10)));
                    Broadcast("leaderboard", LeaderboardObject(limit, Arg("rsBoard") == "alltime"), requestId);
                    break;
                }
            case "lookup":
                {
                    string q = (Arg("rsQuery") ?? "").Trim().TrimStart('@').ToLowerInvariant();
                    var matches = store.Viewers.Values.OrderByDescending(v => v.Xp)
                        .Where(v => (v.Login ?? "").ToLowerInvariant().Contains(q) || (v.Name ?? "").ToLowerInvariant().Contains(q))
                        .Take(25).Select(v => ViewerObject(v)).ToList();
                    Broadcast("lookup", JArray.FromObject(matches), requestId);
                    break;
                }
            case "adjust":
                {
                    Viewer v;
                    if (!store.Viewers.TryGetValue(Arg("rsKey") ?? "", out v)) { Broadcast("error", JToken.FromObject("Viewer not found"), requestId); break; }
                    Adjust(v, ArgLong("rsCoins"), ArgLong("rsXp"), "dock: " + (Arg("rsReason") ?? "manual adjustment"));
                    Broadcast("viewer", ViewerObject(v), requestId);
                    break;
                }
            case "getSettings":
                Broadcast("settings", JObject.FromObject(settings), requestId);
                break;
            case "saveSettings":
                {
                    var incoming = JsonConvert.DeserializeObject<RewardSettings>(Arg("rsSettings") ?? "{}", JsonOpts);
                    if (incoming != null)
                    {
                        string problem = Tidy(incoming);
                        if (problem != null) { Broadcast("error", JToken.FromObject(problem), requestId); break; }
                        settings = incoming;
                        File.WriteAllText(Path.Combine(dataDir, "settings.json"), JsonConvert.SerializeObject(settings, Formatting.Indented));
                        Log("settings", "", 0, 0, "settings updated from dock");
                        nextPresentUtc = DateTime.MinValue;
                        takeoversDone = false;
                        ApplyTakeovers();
                        Broadcast("status", StatusObject());
                    }
                    Broadcast("settings", JObject.FromObject(settings), requestId);
                    boardDirty = true;
                    break;
                }
            case "catalog":
                Broadcast("catalog", CatalogObject(), requestId);
                break;
            case "testItem":
                {
                    ShopItem item = settings.Shop.FirstOrDefault(i => i.Id == Arg("rsItem"));
                    bool ok = item != null && RunShopAction(item, BroadcasterId(), "baldcoin_test", "BaldCoin Test", "", 0);
                    if (ok) Broadcast("tested", JToken.FromObject(item.Name), requestId);
                    else Broadcast("error", JToken.FromObject(item == null ? "Save the shop first, then test." : "Streamer.bot couldn't run it. Is the action still there and switched on?"), requestId);
                    break;
                }
            case "testChat":
                {
                    string bot = null, host = null;
                    try { var b = CPH.TwitchGetBot(); if (b != null) bot = b.UserName; } catch { }
                    try { var b = CPH.TwitchGetBroadcaster(); if (b != null) host = b.UserName; } catch { }
                    if (string.IsNullOrEmpty(host)) { Broadcast("error", JToken.FromObject("Streamer.bot isn't logged in to Twitch. Log in under Platforms > Twitch > Accounts."), requestId); break; }
                    if (!settings.ReplyInChat) { Broadcast("error", JToken.FromObject("Chat messages are switched off. Tick \"Post in chat\" and save first."), requestId); break; }
                    Say(settings.CurrencyName + " is connected to chat. Type " + Main(settings.CmdStats) + " to see yours!");
                    Broadcast("tested", JToken.FromObject(settings.ReplyAsBot && !string.IsNullOrEmpty(bot) ? "Sent as " + bot + ". Check your chat."
                        : "Sent as " + host + (settings.ReplyAsBot ? ": no bot account is logged in to Streamer.bot." : ".") + " Check your chat."), requestId);
                    break;
                }
            case "testAlert":
                {
                    Rank r = settings.Ranks.Count > 1 ? settings.Ranks[settings.Ranks.Count / 2] : RankFor(1);
                    Broadcast("levelUp", new JObject { ["key"] = "test", ["name"] = "BaldCoinTest", ["level"] = r.Level, ["rankName"] = r.Name, ["rankColor"] = RarityColors[RarityFor(r.Level)], ["rarity"] = RarityFor(r.Level), ["rarityName"] = RarityNames[RarityFor(r.Level)], ["discount"] = DiscountFor(r.Level), ["newRank"] = true, ["show"] = true });
                    Broadcast("tested", JToken.FromObject(true), requestId);
                    break;
                }
            case "startSeason":
                {
                    // The dock sends the season it thinks is running, so a double click can't end two seasons.
                    if (ArgLong("rsSeason") != store.State.Season) { Broadcast("error", JToken.FromObject("Season " + store.State.Season + " is running now. Refresh and try again."), requestId); break; }
                    StartSeason();
                    Broadcast("status", StatusObject(), requestId);
                    break;
                }
            case "helpText":
                sbCommands = null; // the dock wants it fresh
                Broadcast("helpText", JArray.FromObject(HelpPages()), requestId);
                break;
            case "profile":
                {
                    Viewer v;
                    store.Viewers.TryGetValue("twitch:" + Arg("rsUserId"), out v);
                    Broadcast("profile", new JObject { ["viewer"] = v == null ? null : ViewerObject(v), ["christmas"] = settings.ChristmasLook, ["theme"] = settings.Theme }, requestId);
                    break;
                }
            case "dropPresent":
                if (present != null) { Broadcast("error", JToken.FromObject("There's already a present on screen."), requestId); break; }
                DropPresent();
                Broadcast("dropped", JToken.FromObject(present.Id), requestId);
                break;
            case "topSanta":
                if (AnnounceTopSanta()) Broadcast("santa", JToken.FromObject(true), requestId);
                else Broadcast("error", JToken.FromObject("Nobody has gifted any " + settings.CurrencyName + " this stream yet."), requestId);
                break;
            case "simulate":
                // Dock/testing: replay an event type with the given args.
                Dispatch(ResolveEventType());
                Broadcast("simulated", JToken.FromObject(Arg("rsSimulate") ?? ""), requestId);
                break;
        }
    }

    // Cleans up settings from the dock. Returns what's wrong if they can't be used.
    private string Tidy(RewardSettings s)
    {
        s.Shop = (s.Shop ?? new List<ShopItem>()).Where(i => i != null).ToList();
        s.Ranks = (s.Ranks ?? new List<Rank>()).Where(x => x != null && !string.IsNullOrWhiteSpace(x.Name)).OrderBy(x => x.Level).ToList();
        s.NiceLines = (s.NiceLines ?? new List<string>()).Where(x => !string.IsNullOrWhiteSpace(x)).ToList();
        s.NaughtyLines = (s.NaughtyLines ?? new List<string>()).Where(x => !string.IsNullOrWhiteSpace(x)).ToList();
        s.IgnoredUsers = s.IgnoredUsers ?? new List<string>();
        s.OwnTakeOver = s.OwnTakeOver ?? new List<string>();
        s.OwnClashOk = s.OwnClashOk ?? new List<string>();
        s.HelpHidden = (s.HelpHidden ?? new List<string>()).Select(x => "!" + (x ?? "").Trim().TrimStart('!').ToLowerInvariant()).Where(x => x.Length > 1).Distinct().ToList();
        s.MaxLevel = Math.Max(5, s.MaxLevel);
        s.SeasonWeeks = Math.Max(1, s.SeasonWeeks);
        s.ShineFirstXp = Math.Max(1, s.ShineFirstXp);
        s.ShineGrowthXp = Math.Max(0, s.ShineGrowthXp);
        s.ShineDiscountEvery = Math.Max(1, s.ShineDiscountEvery);
        s.ShineDiscountMax = Math.Max(0, Math.Min(MaxDiscount, s.ShineDiscountMax));
        s.MaxLevelXp = Math.Max(s.MaxLevel - 1, s.MaxLevelXp);
        s.FirstLevelXp = (int)Math.Max(1, Math.Min(s.MaxLevelXp / (s.MaxLevel - 1), s.FirstLevelXp));
        s.RanksVersion = s.RanksVersion ?? 2; // from the dock: it only ever shows upgraded ranks
        s.LevelUpActionId = s.LevelUpActionId ?? "";
        s.Theme = s.Theme == null ? (s.ChristmasLook ? "christmas" : "none") : new string(s.Theme.Trim().ToLowerInvariant().Where(c => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-').Take(24).ToArray());
        if (s.Theme.Length == 0) s.Theme = "none";
        s.ChristmasLook = s.Theme == "christmas";
        foreach (var x in s.Ranks) { x.ActionId = x.ActionId ?? ""; x.Color = ""; x.Level = Math.Max(1, Math.Min(s.MaxLevel, x.Level)); x.Discount = Math.Max(0, Math.Min(MaxDiscount, x.Discount)); }

        var own = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var f in typeof(RewardSettings).GetFields().Where(x => x.Name.StartsWith("Cmd")))
        {
            var list = Words((string)f.GetValue(s)).Select(w => "!" + w.Trim('!')).Where(w => w.Length > 1).Distinct().ToList();
            if (list.Count == 0) list = Words((string)f.GetValue(new RewardSettings())).ToList();
            f.SetValue(s, string.Join(" ", list));
            foreach (string c in list)
            {
                if (own.ContainsKey(c)) return c + " is used for two different BaldCoin commands.";
                own[c] = f.Name;
            }
        }
        var words = new HashSet<string>();
        foreach (var i in s.Shop)
        {
            if (string.IsNullOrEmpty(i.Id)) i.Id = Guid.NewGuid().ToString("N");
            i.Word = (i.Word ?? "").Trim().TrimStart('!').Replace(" ", "").ToLowerInvariant();
            i.Name = string.IsNullOrWhiteSpace(i.Name) ? i.Word : i.Name.Trim();
            i.TakeOver = i.TakeOver ?? new List<string>();
            i.Price = Math.Max(0, i.Price);
            i.MinLevel = Math.Max(1, i.MinLevel);
            if (i.Word == "") return "\"" + i.Name + "\" needs a command word.";
            if (i.Direct && own.ContainsKey("!" + i.Word)) return "!" + i.Word + " is already a BaldCoin command. Pick another word for \"" + i.Name + "\".";
            if (!words.Add(i.Word)) return "Two shop items use the word \"" + i.Word + "\".";
        }
        return null;
    }

    // ------------------------------------------------------------ core logic

    private void Award(Viewer v, long amount, string reason, bool log = true)
    {
        if (amount <= 0) return;
        int before = LevelOf(v);
        int shineBefore = ShineOf(v);
        v.Xp += amount;
        v.SeasonXp += amount;
        v.Coins += amount;
        v.LastSeenUtc = DateTime.UtcNow;
        dirty = true;
        boardDirty = true;
        if (log) Log("earn", v.Key, amount, amount, reason);
        else LogWatch(v, amount);
        int after = LevelOf(v);
        var evt = ViewerObject(v);
        evt["amount"] = amount;
        evt["reason"] = reason;
        Broadcast("award", evt);
        if ((after > before || ShineOf(v) > shineBefore) && !levelUps.Any(x => x.V == v)) levelUps.Add(new LevelUp { V = v, From = before, FromShine = shineBefore });
    }

    private void Adjust(Viewer v, long coins, long xp, string reason)
    {
        v.Coins = Math.Max(0, v.Coins + coins);
        v.Xp = Math.Max(0, v.Xp + xp);
        v.SeasonXp = Math.Max(0, v.SeasonXp + xp);
        dirty = true;
        boardDirty = true;
        Log("adjust", v.Key, coins, xp, reason);
        Flush(true);
    }

    private bool CanEarn()
    {
        if (settings.EarnWhileOffline) return true;
        if (store.State.Live) return true;
        return ObsStreaming();
    }

    // Streamer.bot waits for OBS here, so an OBS that has stopped responding would
    // block the whole engine. Wait briefly, then carry on with the last known answer.
    private bool ObsStreaming()
    {
        if (obsCheck == null)
        {
            if ((DateTime.UtcNow - obsCheckedUtc).TotalSeconds < 5) return obsStreaming;
            obsCheck = Task.Run(() => { try { return CPH.ObsIsStreaming(0); } catch { return false; } });
            obsCheck.Wait(1500);
        }
        if (obsCheck.IsCompleted)
        {
            obsStreaming = obsCheck.Result;
            obsCheckedUtc = DateTime.UtcNow;
            obsCheck = null;
        }
        return obsStreaming;
    }

    private string CurrentSession()
    {
        if (store.State.Live && !string.IsNullOrEmpty(store.State.SessionId)) return store.State.SessionId;
        // Streamer.bot started mid-stream (no online event seen): one session per local day.
        return "d" + DateTime.Now.ToString("yyyyMMdd");
    }

    private Viewer GetViewer(string userId, string login, string name)
    {
        string key = "twitch:" + userId;
        Viewer v;
        if (!store.Viewers.TryGetValue(key, out v))
        {
            v = new Viewer { Key = key, UserId = userId, FirstSeenUtc = DateTime.UtcNow, LastChatUtc = DateTime.MinValue, LastPresentUtc = DateTime.MinValue };
            store.Viewers[key] = v;
        }
        if (!string.IsNullOrEmpty(login)) v.Login = login.ToLowerInvariant();
        if (!string.IsNullOrEmpty(name)) v.Name = name;
        if (string.IsNullOrEmpty(v.Name)) v.Name = v.Login ?? userId;
        v.LastSeenUtc = DateTime.UtcNow;
        return v;
    }

    private Viewer FindViewer(string nameOrLogin)
    {
        if (string.IsNullOrEmpty(nameOrLogin)) return null;
        string q = nameOrLogin.Trim().TrimStart('@').ToLowerInvariant();
        return store.Viewers.Values.FirstOrDefault(v => v.Login == q || (v.Name ?? "").ToLowerInvariant() == q);
    }

    private bool IsIgnored(string userId, string login)
    {
        if (!settings.IncludeBroadcaster && userId == BroadcasterId()) return true;
        if (userId == BotId()) return true;
        string l = (login ?? "").ToLowerInvariant();
        return settings.IgnoredUsers.Any(x => x.Equals(l, StringComparison.OrdinalIgnoreCase));
    }

    private string BroadcasterId()
    {
        if (broadcasterId == null)
        {
            broadcasterId = Arg("broadcastUserId") ?? "";
            if (broadcasterId == "") try { var b = CPH.TwitchGetBroadcaster(); if (b != null) broadcasterId = b.UserId ?? ""; } catch { }
        }
        return broadcasterId;
    }

    private string BotId()
    {
        if (botId == null)
        {
            botId = "";
            try { var b = CPH.TwitchGetBot(); if (b != null) botId = b.UserId ?? ""; } catch { }
        }
        return botId;
    }

    private int SubValue(string tier)
    {
        string t = (tier ?? "").ToLowerInvariant();
        if (t.Contains("prime")) return settings.SubPrime;
        if (t.Contains("3")) return settings.SubTier3;
        if (t.Contains("2")) return settings.SubTier2;
        return settings.SubTier1;
    }

    private static string TierLabel(string tier)
    {
        string t = (tier ?? "").ToLowerInvariant();
        if (t.Contains("prime")) return "Prime";
        if (t.Contains("3")) return "Tier 3";
        if (t.Contains("2")) return "Tier 2";
        return "Tier 1";
    }

    // Level curve: level L costs FirstLevelXp + growth * (L - 2) more than level L-1, with growth chosen so
    // that MaxLevel takes exactly MaxLevelXp. Defaults: L5 = 82, L20 = 441, L40 = 1,043, L60 = 1,787,
    // L80 = 2,672, L100 = 3,700. Same formula as xpFor() in the dock's calculator (shop.js).
    private long XpFor(int level)
    {
        int max = settings.MaxLevel;
        if (level <= 1) return 0;
        if (level >= max) return settings.MaxLevelXp;
        long first = settings.FirstLevelXp;
        double steps = (max - 1) * (max - 2) / 2.0;
        double growth = Math.Max(0, (settings.MaxLevelXp - first * (max - 1)) / steps);
        int n = level - 1;
        return (long)Math.Round(first * n + growth * n * (n - 1) / 2.0);
    }

    public int LevelFor(long xp)
    {
        int level = 1;
        while (level < settings.MaxLevel && XpFor(level + 1) <= xp) level++;
        return level;
    }

    // 0 at the top level: XP still counts for the leaderboard, but there's no next level.
    private long XpToNext(long xp) { int level = LevelFor(xp); return level >= settings.MaxLevel ? 0 : XpFor(level + 1) - xp; }

    // This season's standings, or all-time (lifetime XP).
    private IEnumerable<Viewer> Ranked(bool allTime = false)
    {
        if (allTime) return store.Viewers.Values.Where(v => v.Xp > 0).OrderByDescending(v => v.Xp).ThenBy(v => v.FirstSeenUtc);
        return store.Viewers.Values.Where(v => v.SeasonXp > 0).OrderByDescending(v => v.SeasonXp).ThenBy(v => v.FirstSeenUtc);
    }

    private int RankOf(Viewer target)
    {
        int i = 1;
        foreach (var v in Ranked()) { if (v == target) return i; i++; }
        return i;
    }

    private bool OnCooldown(string key, int seconds)
    {
        DateTime until;
        DateTime now = DateTime.UtcNow;
        if (cooldowns.TryGetValue(key, out until) && until > now) return true;
        cooldowns[key] = now.AddSeconds(seconds);
        return false;
    }

    private int CooldownLeft(string key)
    {
        DateTime until;
        return cooldowns.TryGetValue(key, out until) ? Math.Max(0, (int)Math.Ceiling((until - DateTime.UtcNow).TotalSeconds)) : 0;
    }

    private void Say(string text) { if (settings.ReplyInChat) CPH.SendMessage(text, settings.ReplyAsBot, true); }

    private void Reply(string text, string msgId)
    {
        if (!settings.ReplyInChat) return;
        if (!string.IsNullOrEmpty(msgId)) CPH.TwitchReplyToMessage(text, msgId, settings.ReplyAsBot, true);
        else CPH.SendMessage(text, settings.ReplyAsBot, true);
    }

    // ------------------------------------------------------- serialization

    private JObject ViewerObject(Viewer v)
    {
        int level = LevelOf(v);
        int shine = ShineOf(v);
        Rank rank = RankFor(level);
        return new JObject
        {
            ["key"] = v.Key,
            ["platform"] = v.Platform,
            ["login"] = v.Login,
            ["name"] = v.Name,
            ["avatar"] = v.Avatar,
            ["xp"] = v.Xp,
            ["seasonXp"] = v.SeasonXp,
            ["season"] = store.State.Season,
            ["shine"] = shine,
            ["shineXp"] = ShineXpFor(shine),
            ["shineToNext"] = ShineToNext(v.Xp),
            ["seasons"] = JArray.FromObject(v.Seasons),
            ["coins"] = v.Coins,
            ["level"] = level,
            ["rankName"] = rank.Name,
            ["rankColor"] = RarityColors[RarityFor(level)],
            ["rankTier"] = settings.Ranks.Count(x => x.Level <= level),
            ["rarity"] = RarityFor(level),
            ["rarityName"] = RarityNames[RarityFor(level)],
            ["maxLevel"] = settings.MaxLevel,
            ["discount"] = DiscountOf(v),
            ["rankDiscount"] = DiscountFor(level),
            ["shineDiscount"] = ShineDiscount(shine),
            ["levelXp"] = XpFor(level),
            ["given"] = v.Given,
            ["received"] = v.Received,
            ["spent"] = v.Spent,
            ["xpToNext"] = XpToNext(v.SeasonXp),
            ["messages"] = v.Messages,
            ["watchMinutes"] = v.WatchSeconds / 60,
            ["bits"] = v.Bits,
            ["subs"] = v.Subs,
            ["giftsGiven"] = v.GiftsGiven,
            ["redemptions"] = v.Redemptions,
            ["firstSeen"] = v.FirstSeenUtc,
            ["lastSeen"] = v.LastSeenUtc,
        };
    }

    private JObject LeaderboardObject(int limit, bool allTime = false)
    {
        var top = Ranked(allTime).Take(limit).ToList();
        FillAvatars(top, 3);
        var arr = new JArray();
        for (int i = 0; i < top.Count; i++)
        {
            var o = ViewerObject(top[i]);
            o["rank"] = i + 1;
            arr.Add(o);
        }
        return new JObject { ["currency"] = settings.CurrencyName, ["total"] = store.Viewers.Count, ["christmas"] = settings.ChristmasLook, ["theme"] = settings.Theme, ["board"] = allTime ? "alltime" : "season", ["season"] = store.State.Season, ["entries"] = arr };
    }

    // Profile pictures via Streamer.bot's own Twitch connection, refreshed weekly.
    private void FillAvatars(List<Viewer> list, int maxLookups)
    {
        foreach (var v in list)
        {
            if (maxLookups <= 0) break;
            if (!string.IsNullOrEmpty(v.Avatar) && (DateTime.UtcNow - v.AvatarCheckedUtc).TotalDays < 7) continue;
            if ((DateTime.UtcNow - v.AvatarCheckedUtc).TotalMinutes < 30) continue; // don't hammer failures
            maxLookups--;
            v.AvatarCheckedUtc = DateTime.UtcNow;
            try
            {
                var info = CPH.TwitchGetExtendedUserInfoById(v.UserId);
                if (info != null && !string.IsNullOrEmpty(info.ProfileImageUrl)) v.Avatar = info.ProfileImageUrl;
            }
            catch { }
            dirty = true;
        }
    }

    private JObject StatusObject()
    {
        return new JObject
        {
            ["engineVersion"] = EngineVersion,
            ["currency"] = settings.CurrencyName,
            ["viewers"] = store.Viewers.Count,
            ["live"] = store.State.Live,
            ["obsStreaming"] = ObsStreaming(),
            ["earning"] = CanEarn(),
            ["session"] = CurrentSession(),
            ["dataDir"] = dataDir,
            ["christmas"] = settings.ChristmasLook,
            ["theme"] = settings.Theme,
            ["presents"] = settings.PresentsEnabled,
            ["season"] = store.State.Season,
            ["seasonStart"] = store.State.SeasonStartUtc,
            ["seasonWeeks"] = settings.SeasonWeeks,
        };
    }

    private void Broadcast(string type, JToken data, string requestId = null)
    {
        var msg = new JObject { ["source"] = WsSource, ["type"] = type, ["data"] = data };
        if (!string.IsNullOrEmpty(requestId)) msg["requestId"] = requestId;
        try { CPH.WebsocketBroadcastJson(msg.ToString(Formatting.None)); } catch { }
    }

    // ----------------------------------------------------------- persistence

    private string StorePath { get { return Path.Combine(dataDir, "viewers.json"); } }

    private void EnsureLoaded()
    {
        if (store != null) return;
        dataDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data", "stream-rewards");
        Directory.CreateDirectory(Path.Combine(dataDir, "backups"));
        Directory.CreateDirectory(Path.Combine(dataDir, "history"));

        settings = new RewardSettings { RanksVersion = 2 };
        string sp = Path.Combine(dataDir, "settings.json");
        if (File.Exists(sp))
        {
            try { settings = JsonConvert.DeserializeObject<RewardSettings>(File.ReadAllText(sp), JsonOpts) ?? new RewardSettings { RanksVersion = 2 }; }
            catch (Exception ex) { CPH.LogWarn("[StreamRewards] settings.json unreadable, using defaults: " + ex.Message); settings = new RewardSettings { RanksVersion = 2 }; }
            if (UpgradeRanks(settings))
            {
                File.Copy(sp, sp + ".before-1.3.0", true);
                File.WriteAllText(sp, JsonConvert.SerializeObject(settings, Formatting.Indented));
                CPH.LogInfo("[StreamRewards] ranks upgraded to rarity colors and cumulative discounts (old settings kept as settings.json.before-1.3.0)");
            }
        }
        else File.WriteAllText(sp, JsonConvert.SerializeObject(settings, Formatting.Indented));
        string bad = Tidy(settings);
        if (bad != null) CPH.LogWarn("[StreamRewards] settings.json: " + bad);

        store = null;
        foreach (string candidate in new[] { StorePath, StorePath + ".tmp" })
        {
            if (!File.Exists(candidate)) continue;
            try { store = JsonConvert.DeserializeObject<StoreFile>(File.ReadAllText(candidate), JsonOpts); if (store != null) break; }
            catch (Exception ex) { CPH.LogWarn("[StreamRewards] could not read " + candidate + ": " + ex.Message); }
        }
        if (store == null)
        {
            if (File.Exists(StorePath))
            {
                // Keep the unreadable file for recovery instead of overwriting it.
                File.Copy(StorePath, StorePath + ".corrupt-" + DateTime.Now.ToString("yyyyMMddHHmmss"), true);
                CPH.LogError("[StreamRewards] viewers.json was unreadable; restore one from data\\stream-rewards\\backups.");
            }
            store = new StoreFile();
        }
        if (store.State == null) store.State = new EngineState();
        if (store.Viewers == null) store.Viewers = new Dictionary<string, Viewer>();
        foreach (var v in store.Viewers.Values) if (v.Seasons == null) v.Seasons = new List<SeasonResult>();
        // 1.2.0 had no seasons: season 1 starts now, everyone at level 1. Their XP so far stays as lifetime XP.
        if (store.Version < 2)
        {
            if (File.Exists(StorePath)) File.Copy(StorePath, StorePath + ".before-1.3.0", true);
            foreach (var v in store.Viewers.Values) v.SeasonXp = 0;
            store.Version = 2;
            store.State.Season = 0;
            dirty = true;
            CPH.LogInfo("[StreamRewards] seasons added: season 1 starts now (old data kept as viewers.json.before-1.3.0)");
        }
        if (store.State.Season < 1)
        {
            store.State.Season = 1;
            store.State.SeasonStartUtc = DateTime.UtcNow;
            dirty = true;
        }
        DailyBackup();
        CPH.LogInfo("[StreamRewards] engine " + EngineVersion + " loaded " + store.Viewers.Count + " viewers");
    }

    private void Flush(bool force)
    {
        if (store == null) return;
        if (dirty && (force || (DateTime.UtcNow - lastSaveUtc).TotalSeconds >= 2))
        {
            try
            {
                string tmp = StorePath + ".tmp";
                File.WriteAllText(tmp, JsonConvert.SerializeObject(store, Formatting.None, JsonOpts));
                if (File.Exists(StorePath)) File.Replace(tmp, StorePath, null);
                else File.Move(tmp, StorePath);
                dirty = false;
                lastSaveUtc = DateTime.UtcNow;
            }
            catch (Exception ex) { CPH.LogWarn("[StreamRewards] save failed: " + ex.Message); }
        }
        if (boardDirty)
        {
            boardDirty = false;
            Broadcast("leaderboard", LeaderboardObject(10));
        }
    }

    private void DailyBackup()
    {
        try
        {
            if (!File.Exists(StorePath)) return;
            string dir = Path.Combine(dataDir, "backups");
            string today = Path.Combine(dir, "viewers-" + DateTime.Now.ToString("yyyy-MM-dd") + ".json");
            if (!File.Exists(today)) File.Copy(StorePath, today);
            foreach (var old in new DirectoryInfo(dir).GetFiles("viewers-*.json").OrderByDescending(f => f.Name).Skip(30)) old.Delete();
        }
        catch (Exception ex) { CPH.LogWarn("[StreamRewards] backup failed: " + ex.Message); }
    }

    // History: one JSON line per change, one file per month.
    private void Log(string kind, string key, long coins, long xp, string reason)
    {
        try
        {
            var line = new JObject { ["t"] = DateTime.UtcNow, ["kind"] = kind, ["key"] = key, ["coins"] = coins, ["xp"] = xp, ["reason"] = reason };
            File.AppendAllText(Path.Combine(dataDir, "history", DateTime.Now.ToString("yyyy-MM") + ".jsonl"), line.ToString(Formatting.None) + "\n");
        }
        catch { }
    }

    // Watch awards are frequent; log them compactly (still auditable).
    private void LogWatch(Viewer v, long amount) { Log("watch", v.Key, amount, amount, "watching"); }

    // ---------------------------------------------------------------- args

    private string Arg(string name)
    {
        object v;
        return args.TryGetValue(name, out v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture) : null;
    }

    private long ArgLong(string name, long fallback = 0)
    {
        long n;
        string s = Arg(name);
        return s != null && long.TryParse(s.Split('.')[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out n) ? n : fallback;
    }

    private bool ArgBool(string name)
    {
        string s = Arg(name);
        return s != null && (s.Equals("true", StringComparison.OrdinalIgnoreCase) || s == "1");
    }

    private static string Str(JObject o, params string[] keys)
    {
        foreach (string k in keys)
        {
            var p = o.Properties().FirstOrDefault(x => x.Name.Equals(k, StringComparison.OrdinalIgnoreCase));
            if (p != null && p.Value.Type != JTokenType.Null && p.Value.ToString() != "") return p.Value.ToString();
        }
        return null;
    }

    private static string Fmt(long n) { return n.ToString("N0", CultureInfo.InvariantCulture); }
}
