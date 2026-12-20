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
    public const string EngineVersion = "1.0.1";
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

        public List<string> IgnoredUsers = new List<string> {
            "streamelements", "nightbot", "moobot", "streamlabs", "fossabot", "wizebot",
            "sery_bot", "soundalerts", "kofistreambot", "streamerbot", "commanderroot", "blerp"
        };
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
        public long Xp;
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
    }

    public class EngineState
    {
        public bool Live;
        public DateTime LastOnlineUtc;
        public DateTime LastOfflineUtc;
        public string SessionId;
    }

    public class StoreFile
    {
        public int Version = 1;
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

    // --------------------------------------------------------------- lifecycle

    public void Init()
    {
        // If loading fails, Execute tries again and tells the dock why.
        try { lock (gate) { EnsureLoaded(); } }
        catch (Exception ex) { CPH.LogError("[StreamRewards] could not load: " + ex); }
        flushTimer = new Timer(_ => { lock (gate) { Flush(false); } }, null, 3000, 3000);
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
                if (!string.IsNullOrEmpty(api)) { HandleApi(api); return true; }
                Dispatch(ResolveEventType());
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
        Award(v, (long)Math.Round(bits * settings.PointsPerBit), "cheered " + bits + " bits");
    }

    private void OnSub(string kind)
    {
        string userId = Arg("userId");
        if (string.IsNullOrEmpty(userId) || IsIgnored(userId, Arg("userName"))) return;
        Viewer v = GetViewer(userId, Arg("userName"), Arg("user"));
        v.Subs++;
        Award(v, SubValue(Arg("tier")), kind + " (" + TierLabel(Arg("tier")) + ")");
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

        if (cmd == "!stats")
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
            int rank = RankOf(target);
            Reply("@" + target.Name + ": Level " + LevelFor(target.Xp) + " | " + Fmt(target.Coins) + " " + settings.CurrencyName
                + " | " + Fmt(target.Xp) + " XP | #" + rank + " of " + Fmt(store.Viewers.Count)
                + " | " + XpToNext(target.Xp) + " XP to level " + (LevelFor(target.Xp) + 1), msgId);
        }
        else if (cmd == "!leaderboard")
        {
            if (OnCooldown("leaderboard", settings.LeaderboardCooldownSeconds)) return;
            var top = Ranked().Take(Math.Max(1, settings.LeaderboardChatSize)).ToList();
            if (top.Count == 0) { Reply("Nobody has earned " + settings.CurrencyName + " yet!", msgId); return; }
            var sb = new StringBuilder(settings.CurrencyName + " leaderboard: ");
            for (int i = 0; i < top.Count; i++)
            {
                if (i > 0) sb.Append(" | ");
                sb.Append(i + 1).Append(". ").Append(top[i].Name).Append(" (Lv ").Append(LevelFor(top[i].Xp)).Append(", ").Append(Fmt(top[i].Xp)).Append(" XP)");
            }
            Reply(sb.ToString(), msgId);
        }
        else if (cmd == "!addpoints" || cmd == "!removepoints")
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
            long delta = cmd == "!addpoints" ? amount : -amount;
            Adjust(target, delta, delta, cmd + " by " + name);
            Reply("@" + target.Name + " now has " + Fmt(target.Coins) + " " + settings.CurrencyName + " (" + (delta > 0 ? "+" : "") + Fmt(delta) + ").", msgId);
        }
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
                    Broadcast("leaderboard", LeaderboardObject(limit), requestId);
                    break;
                }
            case "lookup":
                {
                    string q = (Arg("rsQuery") ?? "").Trim().TrimStart('@').ToLowerInvariant();
                    var matches = Ranked()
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
                        settings = incoming;
                        File.WriteAllText(Path.Combine(dataDir, "settings.json"), JsonConvert.SerializeObject(settings, Formatting.Indented));
                        Log("settings", "", 0, 0, "settings updated from dock");
                    }
                    Broadcast("settings", JObject.FromObject(settings), requestId);
                    boardDirty = true;
                    break;
                }
            case "simulate":
                // Dock/testing: replay an event type with the given args.
                Dispatch(ResolveEventType());
                Broadcast("simulated", JToken.FromObject(Arg("rsSimulate") ?? ""), requestId);
                break;
        }
    }

    // ------------------------------------------------------------ core logic

    private void Award(Viewer v, long amount, string reason, bool log = true)
    {
        if (amount <= 0) return;
        int before = LevelFor(v.Xp);
        v.Xp += amount;
        v.Coins += amount;
        v.LastSeenUtc = DateTime.UtcNow;
        dirty = true;
        boardDirty = true;
        if (log) Log("earn", v.Key, amount, amount, reason);
        else LogWatch(v, amount);
        int after = LevelFor(v.Xp);
        var evt = ViewerObject(v);
        evt["amount"] = amount;
        evt["reason"] = reason;
        Broadcast("award", evt);
        if (after > before)
        {
            var lv = ViewerObject(v);
            lv["fromLevel"] = before;
            Broadcast("levelUp", lv);
        }
    }

    private void Adjust(Viewer v, long coins, long xp, string reason)
    {
        v.Coins = Math.Max(0, v.Coins + coins);
        v.Xp = Math.Max(0, v.Xp + xp);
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

    // Level curve: reaching level L takes 50*L*(L-1) XP
    // (L2 = 100, L3 = 300, L5 = 1,000, L10 = 4,500, L20 = 19,000).
    public static int LevelFor(long xp)
    {
        int level = 1;
        while (50L * (level + 1) * level <= xp) level++;
        return level;
    }

    private static long XpToNext(long xp)
    {
        int l = LevelFor(xp);
        return 50L * (l + 1) * l - xp;
    }

    private IEnumerable<Viewer> Ranked()
    {
        return store.Viewers.Values.Where(v => v.Xp > 0).OrderByDescending(v => v.Xp).ThenBy(v => v.FirstSeenUtc);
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

    private void Reply(string text, string msgId)
    {
        if (!settings.ReplyInChat) return;
        if (!string.IsNullOrEmpty(msgId)) CPH.TwitchReplyToMessage(text, msgId, settings.ReplyAsBot, true);
        else CPH.SendMessage(text, settings.ReplyAsBot, true);
    }

    // ------------------------------------------------------- serialization

    private JObject ViewerObject(Viewer v)
    {
        return new JObject
        {
            ["key"] = v.Key,
            ["platform"] = v.Platform,
            ["login"] = v.Login,
            ["name"] = v.Name,
            ["avatar"] = v.Avatar,
            ["xp"] = v.Xp,
            ["coins"] = v.Coins,
            ["level"] = LevelFor(v.Xp),
            ["xpToNext"] = XpToNext(v.Xp),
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

    private JObject LeaderboardObject(int limit)
    {
        var top = Ranked().Take(limit).ToList();
        FillAvatars(top, 3);
        var arr = new JArray();
        for (int i = 0; i < top.Count; i++)
        {
            var o = ViewerObject(top[i]);
            o["rank"] = i + 1;
            arr.Add(o);
        }
        return new JObject { ["currency"] = settings.CurrencyName, ["total"] = store.Viewers.Count, ["entries"] = arr };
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

        settings = new RewardSettings();
        string sp = Path.Combine(dataDir, "settings.json");
        if (File.Exists(sp))
        {
            try { settings = JsonConvert.DeserializeObject<RewardSettings>(File.ReadAllText(sp), JsonOpts) ?? new RewardSettings(); }
            catch (Exception ex) { CPH.LogWarn("[StreamRewards] settings.json unreadable, using defaults: " + ex.Message); }
        }
        else File.WriteAllText(sp, JsonConvert.SerializeObject(settings, Formatting.Indented));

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
