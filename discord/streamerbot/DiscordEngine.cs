// =============================================================================
//  Stream Tools Discord engine, for Streamer.bot 1.0+
//  Installed and updated by the Stream Tools setup wizard. Do not edit inside
//  Streamer.bot: changes are overwritten on update. Edit the repo copy instead.
//
//  Keeps one connection to Discord (the gateway) for the streamer's own bot,
//  remembers the server's channels, and answers the Discord dock, which calls
//  this action with DoAction { rsCommand, rsRequestId, ... } and gets replies
//  broadcast as { source:"stream-discord", type, requestId, data }.
//
//  The bot token is stored encrypted for this Windows user (DPAPI) in
//  <Streamer.bot>\data\stream-discord\token.bin. It is never broadcast, logged
//  or written anywhere else.
// =============================================================================
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

public class CPHInline
{
    public const string EngineVersion = "1.4.2";
    public const string WsSource = "stream-discord";
    private const string ApiBase = "https://discord.com/api/v10";
    private const string GatewayUrl = "wss://gateway.discord.gg";

    // GUILDS, GUILD_MEMBERS (privileged), GUILD_MESSAGES, MESSAGE_CONTENT (privileged)
    private const int Intents = (1 << 0) | (1 << 1) | (1 << 9) | (1 << 15);
    // What the invite link asks for: view channels, send messages, embed links,
    // attach files, read message history, send messages in threads.
    public const long InvitePermissions = (1L << 10) | (1L << 11) | (1L << 14) | (1L << 15) | (1L << 16) | (1L << 38);

    private const long PAdmin = 1L << 3, PView = 1L << 10, PSend = 1L << 11, PAttach = 1L << 15, PHistory = 1L << 16, PSendThreads = 1L << 38;
    // Application flags that say the privileged intents are switched on (either variant).
    private const long FlagMembers = (1L << 14) | (1L << 15), FlagContent = (1L << 18) | (1L << 19);
    private static readonly byte[] TokenEntropy = Encoding.UTF8.GetBytes("StreamTools.Discord.v1");
    private const int MaxTabs = 12;
    private const int PageSize = 50;

    // ---------------------------------------------------------------- models

    public class DiscordSettings
    {
        // The server to use when the bot is in more than one. Empty = the only one it's in.
        public string GuildId = "";
        // Channels shown as tabs in the dock, in order.
        public List<string> Tabs = new List<string>();
        // How featured posts look on stream.
        public OverlayLook Overlay = new OverlayLook();
    }

    public class OverlayLook
    {
        public string Style = "dark";        // dark | light | glass
        public string Accent = "#5865F2";
        public double TextScale = 1.0;       // 0.6 - 2
        public string Position = "center";   // center | left | right | top | bottom
        public int MaxWidth = 70;            // percent of the source width for message cards
        public bool ShowAvatar = true;
        public bool ShowChannel = true;
        public bool ShowTime = false;
        public bool HideSpoilers = true;     // spoiler text and pictures stay hidden on stream
        public string Layout = "auto";       // what Show uses: auto | post | card | image | imageName
        // The join alert (alerts.html)
        public string JoinTitle = "New Discord member!";
        public string JoinText = "Welcome to {server}";   // {server} = the server's name
        public int JoinSeconds = 8;
    }

    // Everyone the bot has seen join. Status: pending (waiting for the operator), shown, dismissed,
    // or history (already a member when Stream Tools first looked, so nobody needs to approve them).
    public class JoinEntry
    {
        public string Key = "";          // user id + join time: someone who leaves and rejoins gets a new entry
        public string UserId = "", Name = "", Username = "", Avatar = "";
        public string JoinedAt = "";     // ISO time from Discord
        public string Status = "pending";
        public bool Live;                // seen as it happened (otherwise found later in the member list)
        public string LeftAt;
        public string ShownAt;
    }

    public class JoinStore
    {
        public bool FirstSyncDone;
        public string GuildId = "";
        public List<JoinEntry> Joins = new List<JoinEntry>();
    }

    private class GuildCache
    {
        public string Id = "", Name = "", Icon = "", OwnerId = "";
        public int MemberCount;
        public int BoostTier;
        public bool Unavailable;
        public Dictionary<string, JObject> Channels = new Dictionary<string, JObject>();   // channels and threads
        public Dictionary<string, JObject> Roles = new Dictionary<string, JObject>();
        public List<string> MyRoles = new List<string>();
        // Members by user id (all of them for servers under 250 members; otherwise the ones seen so far).
        public Dictionary<string, JObject> Members = new Dictionary<string, JObject>();
    }

    // One gateway run. A new token or a reconnect request replaces it; the old one stops itself.
    private class Gateway
    {
        public CancellationTokenSource Cts = new CancellationTokenSource();
        public ClientWebSocket Ws;
        public string SessionId, ResumeUrl;
        public long? Seq;
        public volatile bool Acked = true;
        public readonly SemaphoreSlim SendLock = new SemaphoreSlim(1, 1);
    }

    private class FatalGatewayException : Exception { public FatalGatewayException(string m) : base(m) { } }

    public class DiscordApiException : Exception
    {
        public int Status, Code;
        public DiscordApiException(int status, int code, string message) : base(message) { Status = status; Code = code; }
    }

    // ----------------------------------------------------------------- state

    private readonly object gate = new object();
    private static readonly JsonSerializerSettings JsonOpts = new JsonSerializerSettings { ObjectCreationHandling = ObjectCreationHandling.Replace };
    // Discord's timestamps stay exactly as sent (ISO text), not turned into this PC's date format.
    private static readonly JsonSerializerSettings RawJson = new JsonSerializerSettings { DateParseHandling = DateParseHandling.None };
    private static JToken ParseJson(string text) { return JsonConvert.DeserializeObject<JToken>(text, RawJson); }
    private readonly Random random = new Random();
    private string dataDir;
    private DiscordSettings settings = new DiscordSettings();
    private string token;
    private HttpClient http;
    private Gateway gw;
    private string state = "starting", stateDetail = "";
    private JObject botUser;
    private string appId = "";
    private long? appFlags;
    private readonly Dictionary<string, GuildCache> guilds = new Dictionary<string, GuildCache>();
    private Timer statusTimer;
    private bool statusDirty;
    // What's on stream, and the queue. Both only change when the operator clicks something.
    private JObject onAir;
    private List<JObject> queue = new List<JObject>();
    private const int MaxQueue = 50;
    private JoinStore joins = new JoinStore();
    // The join alert on screen now (entry key), and when it goes away. The engine ends it, not just the page:
    // browsers can slow a page's timers to once a minute when it has been in the background.
    private string alertEntry;
    private DateTime alertUntil;
    private const int MaxJoins = 5000;
    private string syncedGuild = ""; // server whose member list was compared on this connection
    // Files arrive from the dock in pieces (Streamer.bot's websocket isn't made for big messages).
    private class Upload { public string Name = "", Type = ""; public string[] Parts; public DateTime Started = DateTime.UtcNow; }
    private readonly Dictionary<string, Upload> uploads = new Dictionary<string, Upload>();

    // ------------------------------------------------------------- lifecycle

    // Only one copy of the engine may talk to Discord. Streamer.bot can create a second copy (two calls
    // while it compiles, or a recompile), so copies find each other through the AppDomain: a new copy
    // stops the old one, and an old copy hands any command it still gets to the new one.
    private const string ActiveKey = "StreamTools.Discord.Stop", ApiKey = "StreamTools.Discord.Api";
    private static readonly object DomainLock = string.Intern("StreamTools.Discord.Lock");
    private volatile bool retired;

    private void Retire()
    {
        retired = true;
        try { if (statusTimer != null) statusTimer.Dispose(); } catch { }
        StopGateway();
    }

    public void Init()
    {
        lock (DomainLock)
        {
            var previous = AppDomain.CurrentDomain.GetData(ActiveKey) as Action;
            if (previous != null) try { previous(); } catch { }
            AppDomain.CurrentDomain.SetData(ActiveKey, (Action)Retire);
            AppDomain.CurrentDomain.SetData(ApiKey, (Action<string, string, Dictionary<string, string>>)RunApi);
        }
        try
        {
            dataDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data", "stream-discord");
            Directory.CreateDirectory(dataDir);
            http = new HttpClient { Timeout = TimeSpan.FromSeconds(120) }; // room for 10 MB uploads on a slow line
            http.DefaultRequestHeaders.UserAgent.ParseAdd("DiscordBot (https://github.com/8r0wnie/stream-tools, " + EngineVersion + ")");
            lock (gate)
            {
                LoadSettings();
                LoadQueue();
                LoadJoins();
                token = LoadToken();
            }
            // Status changes come in bursts while connecting; tell the dock at most twice a second.
            statusTimer = new Timer(_ => FlushStatus(), null, 500, 500);
            StartGateway();
        }
        catch (Exception ex)
        {
            CPH.LogError("[StreamDiscord] could not start: " + ex.Message);
            SetState("error", "The Discord engine couldn't start: " + ex.Message);
        }
    }

    public void Dispose()
    {
        lock (DomainLock)
        {
            var mine = AppDomain.CurrentDomain.GetData(ActiveKey) as Action;
            if (mine != null && mine.Target == this)
            {
                AppDomain.CurrentDomain.SetData(ActiveKey, null);
                AppDomain.CurrentDomain.SetData(ApiKey, null);
            }
        }
        Retire();
        try { if (http != null) http.Dispose(); } catch { }
    }

    public bool Execute()
    {
        string cmd = Arg("rsCommand");
        if (string.IsNullOrEmpty(cmd)) return true;
        string requestId = Arg("rsRequestId");
        // Copy the arguments now: the work runs after this action has finished.
        var a = new Dictionary<string, string>();
        foreach (var kv in args) a[kv.Key] = kv.Value == null ? null : Convert.ToString(kv.Value, CultureInfo.InvariantCulture);
        if (retired)
        {
            // A newer copy of the engine is running: it has the connection and the current state.
            var api = AppDomain.CurrentDomain.GetData(ApiKey) as Action<string, string, Dictionary<string, string>>;
            if (api != null && api.Target != this) { api(cmd, requestId, a); return true; }
        }
        RunApi(cmd, requestId, a);
        return true;
    }

    private void RunApi(string cmd, string requestId, Dictionary<string, string> a)
    {
        Task.Run(async () =>
        {
            try { await HandleApi(cmd, requestId, a); }
            catch (Exception ex)
            {
                CPH.LogWarn("[StreamDiscord] " + cmd + ": " + ex.Message);
                Broadcast("error", JToken.FromObject(Friendly(ex)), requestId);
            }
        });
    }

    // ------------------------------------------------------------------- API

    private async Task HandleApi(string cmd, string requestId, Dictionary<string, string> a)
    {
        switch (cmd)
        {
            case "status":
                Broadcast("status", StatusObject(), requestId);
                break;

            case "setToken":
                {
                    string t = CleanToken(Get(a, "rsToken"));
                    if (t == null) { Broadcast("error", JToken.FromObject("That doesn't look like a bot token. In the Developer Portal open your app > Bot, click Reset Token, then Copy, and paste it here."), requestId); break; }
                    JObject me, app;
                    try
                    {
                        me = (JObject)await Rest(HttpMethod.Get, "/users/@me", null, t);
                        app = (JObject)await Rest(HttpMethod.Get, "/oauth2/applications/@me", null, t);
                    }
                    catch (DiscordApiException ex) when (ex.Status == 401)
                    {
                        Broadcast("error", JToken.FromObject("Discord says that token isn't valid. It may have been reset since you copied it. Reset it again, copy it, and paste the new one."), requestId);
                        break;
                    }
                    SaveToken(t);
                    lock (gate)
                    {
                        token = t;
                        botUser = me;
                        appId = (string)app["id"] ?? "";
                        appFlags = app["flags"] != null ? (long?)(long)app["flags"] : null;
                        guilds.Clear();
                    }
                    CPH.LogInfo("[StreamDiscord] bot token saved for " + (string)me["username"]);
                    StartGateway();
                    Broadcast("status", StatusObject(), requestId);
                    break;
                }

            case "forgetToken":
                StopGateway();
                lock (gate)
                {
                    token = null;
                    botUser = null;
                    appId = "";
                    appFlags = null;
                    guilds.Clear();
                }
                try { File.Delete(TokenPath); } catch { }
                CPH.LogInfo("[StreamDiscord] bot token removed");
                SetState("no-token", "No bot set up yet.");
                Broadcast("status", StatusObject(), requestId);
                break;

            case "reconnect":
                StartGateway();
                Broadcast("status", StatusObject(), requestId);
                break;

            case "channels":
                Broadcast("channels", ChannelsObject(), requestId);
                break;

            case "getSettings":
                lock (gate) Broadcast("settings", JObject.FromObject(settings), requestId);
                break;

            case "saveSettings":
                {
                    // Only the parts that were sent change: GuildId, Tabs and/or Overlay.
                    JObject j;
                    DiscordSettings incoming;
                    try { j = (JObject)ParseJson(Get(a, "rsSettings") ?? ""); incoming = j.ToObject<DiscordSettings>(JsonSerializer.Create(JsonOpts)); }
                    catch { j = null; incoming = null; }
                    if (incoming == null) { Broadcast("error", JToken.FromObject("Those settings couldn't be read."), requestId); break; }
                    bool lookChanged = j["Overlay"] is JObject;
                    lock (gate)
                    {
                        if (j["GuildId"] != null && guilds.ContainsKey(incoming.GuildId ?? "")) settings.GuildId = incoming.GuildId;
                        if (j["Tabs"] is JArray)
                        {
                            var g = CurrentGuild();
                            var tabs = new List<string>();
                            foreach (string id in incoming.Tabs ?? new List<string>())
                            {
                                if (string.IsNullOrEmpty(id) || tabs.Contains(id)) continue;
                                // Keep tabs we can't check right now (server not loaded yet); drop ones that are gone.
                                if (g != null && !g.Channels.ContainsKey(id)) continue;
                                tabs.Add(id);
                                if (tabs.Count >= MaxTabs) break;
                            }
                            settings.Tabs = tabs;
                        }
                        if (lookChanged) settings.Overlay = TidyLook(incoming.Overlay);
                        SaveSettings();
                        StartJoinSync(); // a different server may have been picked
                    }
                    Broadcast("status", StatusObject(), requestId);
                    if (lookChanged) Broadcast("onAir", OnAirObject(null));
                    break;
                }

            case "messages":
                {
                    // A page of a channel's messages, newest first. rsBefore = the oldest message the dock already has.
                    string channelId = Get(a, "rsChannel") ?? "";
                    string before = Get(a, "rsBefore") ?? "";
                    GuildCache g;
                    JObject ch;
                    lock (gate)
                    {
                        g = CurrentGuild();
                        ch = null;
                        if (g == null || !g.Channels.TryGetValue(channelId, out ch)) { Broadcast("error", JToken.FromObject("That channel isn't in your server (any more)."), requestId); break; }
                    }
                    if (!Regex.IsMatch(before, @"^\d{0,20}$")) before = "";
                    JArray raw;
                    try { raw = (JArray)await Rest(HttpMethod.Get, "/channels/" + channelId + "/messages?limit=" + PageSize + (before != "" ? "&before=" + before : "")); }
                    catch (DiscordApiException ex) when (ex.Status == 403)
                    {
                        Broadcast("error", JToken.FromObject("The bot can't read #" + (string)ch["name"] + ". In Discord, give " + BotName() + " View Channel and Read Message History in that channel's permissions."), requestId);
                        break;
                    }
                    var list = new JArray();
                    lock (gate) foreach (JObject m in raw) list.Add(NormalizeMessage(g, m));
                    Broadcast("messages", new JObject { ["channel"] = channelId, ["messages"] = list, ["more"] = raw.Count >= PageSize }, requestId);
                    break;
                }

            case "onAir":
                Broadcast("onAir", OnAirObject(null), requestId);
                break;

            case "show":
            case "queueAdd":
                {
                    // Fetched fresh from Discord: proves it still exists, and renews picture links (they expire).
                    string channelId = Get(a, "rsChannel") ?? "", messageId = Get(a, "rsMessage") ?? "", pick = Get(a, "rsPick") ?? "";
                    var item = await FetchItem(channelId, messageId, pick, requestId);
                    if (item == null) break;
                    string layout = Get(a, "rsLayout");
                    lock (gate)
                    {
                        if (cmd == "show")
                        {
                            item["layout"] = ValidLayout(layout) ?? settings.Overlay.Layout;
                            onAir = item;
                        }
                        else
                        {
                            if (queue.Any(q => (string)q["key"] == (string)item["key"])) { Broadcast("error", JToken.FromObject("That's already in the queue."), requestId); break; }
                            if (queue.Count >= MaxQueue) { Broadcast("error", JToken.FromObject("The queue is full (" + MaxQueue + "). Remove a few first."), requestId); break; }
                            queue.Add(item);
                            SaveQueue();
                        }
                    }
                    if (cmd == "show") Broadcast("onAir", OnAirObject(null), requestId);
                    else Broadcast("queue", QueueObject(), requestId);
                    break;
                }

            case "clear":
                lock (gate) onAir = null;
                Broadcast("onAir", OnAirObject(null), requestId);
                break;

            case "layout":
                lock (gate)
                {
                    string l = ValidLayout(Get(a, "rsLayout"));
                    if (onAir != null && l != null) onAir["layout"] = l;
                }
                Broadcast("onAir", OnAirObject(null), requestId);
                break;

            case "queue":
                Broadcast("queue", QueueObject(), requestId);
                break;

            case "queueRemove":
            case "queueMove":
            case "queueClear":
                lock (gate)
                {
                    string key = Get(a, "rsKey") ?? "";
                    int i = queue.FindIndex(q => (string)q["key"] == key);
                    if (cmd == "queueClear") queue.Clear();
                    else if (i >= 0 && cmd == "queueRemove") queue.RemoveAt(i);
                    else if (i >= 0)
                    {
                        int j = Math.Max(0, Math.Min(queue.Count - 1, i + (Get(a, "rsBy") == "-1" ? -1 : 1)));
                        var x = queue[i]; queue.RemoveAt(i); queue.Insert(j, x);
                    }
                    SaveQueue();
                }
                Broadcast("queue", QueueObject(), requestId);
                break;

            case "queueShow":
            case "next":
            case "prev":
                {
                    // Next/Previous step through the queue from whatever is on air.
                    JObject q = null;
                    lock (gate)
                    {
                        int cur = onAir == null ? -1 : queue.FindIndex(x => (string)x["key"] == (string)onAir["key"]);
                        int i = cmd == "queueShow" ? queue.FindIndex(x => (string)x["key"] == (Get(a, "rsKey") ?? ""))
                              : cmd == "next" ? cur + 1 : (cur < 0 ? queue.Count - 1 : cur - 1);
                        if (i >= 0 && i < queue.Count) q = queue[i];
                    }
                    if (q == null) { Broadcast("error", JToken.FromObject(cmd == "queueShow" ? "That's no longer in the queue." : cmd == "next" ? "Nothing after this in the queue." : "Nothing before this in the queue."), requestId); break; }
                    var item = await FetchItem((string)q["message"]["channel"], (string)q["message"]["id"], (string)q["pick"] ?? "", requestId);
                    if (item == null)
                    {
                        lock (gate) { queue.RemoveAll(x => (string)x["key"] == (string)q["key"]); SaveQueue(); }
                        Broadcast("queue", QueueObject());
                        break;
                    }
                    lock (gate)
                    {
                        item["layout"] = settings.Overlay.Layout;
                        onAir = item;
                        int i = queue.FindIndex(x => (string)x["key"] == (string)item["key"]);
                        if (i >= 0) queue[i] = item; // fresher copy
                        SaveQueue();
                    }
                    Broadcast("onAir", OnAirObject(null), requestId);
                    Broadcast("queue", QueueObject());
                    break;
                }

            case "joins":
                Broadcast("joins", JoinsObject(), requestId);
                break;

            case "joinHide":
                HideAlert();
                Broadcast("joins", JoinsObject(), requestId);
                break;

            case "joinShow":
            case "joinDismiss":
            case "joinDismissAll":
                {
                    JObject alert = null;
                    lock (gate)
                    {
                        string key = Get(a, "rsKey") ?? "";
                        var e = joins.Joins.FirstOrDefault(x => x.Key == key);
                        if (cmd != "joinDismissAll" && e == null) { Broadcast("error", JToken.FromObject("That join isn't in the list any more."), requestId); break; }
                        if (cmd == "joinDismissAll") { foreach (var x in joins.Joins.Where(x => x.Status == "pending")) x.Status = "dismissed"; }
                        else if (cmd == "joinDismiss") e.Status = "dismissed";
                        else
                        {
                            e.Status = "shown";
                            e.ShownAt = DateTime.UtcNow.ToString("o");
                            var g = CurrentGuild();
                            alertEntry = e.Key;
                            alertUntil = DateTime.UtcNow.AddSeconds(settings.Overlay.JoinSeconds);
                            alert = new JObject
                            {
                                ["key"] = e.Key + ":" + e.ShownAt,
                                ["entry"] = e.Key,
                                ["name"] = e.Name,
                                ["avatar"] = e.Avatar,
                                ["server"] = g == null ? "" : g.Name,
                                ["look"] = JObject.FromObject(settings.Overlay),
                            };
                        }
                        SaveJoins();
                    }
                    if (alert != null) Broadcast("joinAlert", alert);
                    Broadcast("joins", JoinsObject(), requestId);
                    break;
                }

            case "upload":
                {
                    // One piece of a file: rsUpload (id), rsIndex, rsTotal, rsData (base64), rsName, rsType.
                    string id = Get(a, "rsUpload") ?? "";
                    int index, total;
                    int.TryParse(Get(a, "rsIndex"), out index);
                    int.TryParse(Get(a, "rsTotal"), out total);
                    if (!Regex.IsMatch(id, "^[A-Za-z0-9]{6,40}$") || total < 1 || total > 400 || index < 0 || index >= total)
                    {
                        Broadcast("error", JToken.FromObject("That file piece didn't make sense. Try attaching the file again."), requestId);
                        break;
                    }
                    lock (gate)
                    {
                        foreach (var old in uploads.Where(x => (DateTime.UtcNow - x.Value.Started).TotalMinutes > 30).Select(x => x.Key).ToList()) uploads.Remove(old);
                        Upload u;
                        if (!uploads.TryGetValue(id, out u)) uploads[id] = u = new Upload { Parts = new string[total] };
                        if (u.Parts.Length != total) { Broadcast("error", JToken.FromObject("That file piece didn't match. Attach the file again."), requestId); break; }
                        u.Name = Get(a, "rsName") ?? u.Name;
                        u.Type = Get(a, "rsType") ?? u.Type;
                        u.Parts[index] = Get(a, "rsData") ?? "";
                    }
                    Broadcast("uploaded", new JObject { ["id"] = id, ["index"] = index }, requestId);
                    break;
                }

            case "send":
                {
                    // Posts as the bot. rsNonce makes Discord ignore a second copy of the same send
                    // (double click, retry after a timeout). Mentions only notify people when rsPing is on.
                    string channelId = Get(a, "rsChannel") ?? "";
                    string content = Get(a, "rsContent") ?? "";
                    string nonce = Get(a, "rsNonce") ?? "";
                    string replyTo = Get(a, "rsReplyTo") ?? "";
                    bool ping = Get(a, "rsPing") == "1";
                    var fileIds = (Get(a, "rsUploads") ?? "").Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries);
                    JObject ch;
                    long perms;
                    GuildCache g;
                    lock (gate)
                    {
                        g = CurrentGuild();
                        ch = null;
                        if (g == null || !g.Channels.TryGetValue(channelId, out ch)) { Broadcast("error", JToken.FromObject("That channel isn't in your server (any more)."), requestId); break; }
                        perms = Permissions(g, ch);
                    }
                    if ((perms & PView) == 0 || (perms & (IsThread(ch) ? PSendThreads : PSend)) == 0) { Broadcast("error", JToken.FromObject(BotName() + " isn't allowed to post in #" + (string)ch["name"] + ". Give it Send Messages there in Discord."), requestId); break; }
                    if (fileIds.Length > 0 && (perms & PAttach) == 0) { Broadcast("error", JToken.FromObject(BotName() + " isn't allowed to attach files in #" + (string)ch["name"] + ". Give it Attach Files there, or send without the files."), requestId); break; }
                    if (content.Trim().Length == 0 && fileIds.Length == 0) { Broadcast("error", JToken.FromObject("The message is empty."), requestId); break; }
                    if (content.Length > 2000) { Broadcast("error", JToken.FromObject("Discord messages can be at most 2,000 characters (this one is " + content.Length.ToString("N0") + ")."), requestId); break; }
                    if (fileIds.Length > 10) { Broadcast("error", JToken.FromObject("Discord allows at most 10 files per message."), requestId); break; }

                    // Put the files back together.
                    var files = new List<KeyValuePair<Upload, byte[]>>();
                    string missing = null;
                    lock (gate)
                    {
                        foreach (string id in fileIds)
                        {
                            Upload u;
                            if (!uploads.TryGetValue(id, out u) || u.Parts.Any(x => x == null)) { missing = id; break; }
                            try { files.Add(new KeyValuePair<Upload, byte[]>(u, Convert.FromBase64String(string.Concat(u.Parts)))); }
                            catch { missing = id; break; }
                        }
                    }
                    if (missing != null) { Broadcast("error", JToken.FromObject("A file didn't arrive completely. Remove it, attach it again and send."), requestId); break; }
                    long limit = UploadLimit(g), totalBytes = files.Sum(f => (long)f.Value.Length);
                    if (totalBytes > limit) { Broadcast("error", JToken.FromObject("The files add up to " + (totalBytes / 1048576.0).ToString("0.0") + " MB; your server allows " + (limit / 1048576) + " MB per message."), requestId); break; }

                    var body = new JObject
                    {
                        ["content"] = content,
                        ["allowed_mentions"] = new JObject { ["parse"] = ping ? new JArray("users", "roles", "everyone") : new JArray() },
                    };
                    if (Regex.IsMatch(nonce, @"^[A-Za-z0-9]{1,25}$")) { body["nonce"] = nonce; body["enforce_nonce"] = true; }
                    if (Regex.IsMatch(replyTo, @"^\d{1,20}$")) body["message_reference"] = new JObject { ["message_id"] = replyTo, ["fail_if_not_exists"] = false };
                    JObject sent;
                    if (files.Count == 0) sent = (JObject)await Rest(HttpMethod.Post, "/channels/" + channelId + "/messages", body);
                    else
                    {
                        var atts = new JArray();
                        for (int i = 0; i < files.Count; i++) atts.Add(new JObject { ["id"] = i, ["filename"] = SafeFileName(files[i].Key.Name) });
                        body["attachments"] = atts;
                        sent = (JObject)await RestMultipart("/channels/" + channelId + "/messages", body, files);
                    }
                    lock (gate) foreach (string id in fileIds) uploads.Remove(id);
                    Broadcast("sent", new JObject { ["id"] = (string)sent["id"], ["channel"] = channelId, ["channelName"] = (string)ch["name"] }, requestId);
                    break;
                }

            default:
                Broadcast("error", JToken.FromObject("The Discord engine doesn't know \"" + cmd + "\". Is the dock newer than the engine? Run Stream Tools setup again."), requestId);
                break;
        }
    }

    private JObject StatusObject()
    {
        lock (gate)
        {
            var g = CurrentGuild();
            var o = new JObject
            {
                ["engineVersion"] = EngineVersion,
                ["state"] = state,
                ["detail"] = stateDetail,
                ["hasToken"] = !string.IsNullOrEmpty(token),
                ["bot"] = botUser == null ? null : new JObject
                {
                    ["id"] = (string)botUser["id"],
                    ["name"] = (string)botUser["global_name"] ?? (string)botUser["username"],
                    ["username"] = (string)botUser["username"],
                    ["avatar"] = AvatarUrl(botUser),
                },
                ["inviteUrl"] = string.IsNullOrEmpty(appId) ? null
                    : "https://discord.com/oauth2/authorize?client_id=" + appId + "&scope=bot%20applications.commands&permissions=" + InvitePermissions,
                ["intents"] = appFlags == null ? null : new JObject
                {
                    ["members"] = (appFlags.Value & FlagMembers) != 0,
                    ["content"] = (appFlags.Value & FlagContent) != 0,
                },
                ["guilds"] = new JArray(guilds.Values.Where(x => !x.Unavailable).OrderBy(x => x.Name).Select(x => new JObject
                {
                    ["id"] = x.Id, ["name"] = x.Name, ["icon"] = GuildIcon(x),
                })),
                ["guild"] = g == null ? null : new JObject
                {
                    ["id"] = g.Id, ["name"] = g.Name, ["icon"] = GuildIcon(g), ["members"] = g.MemberCount,
                    ["uploadLimit"] = UploadLimit(g),
                },
            };
            var tabs = new JArray();
            foreach (string id in settings.Tabs)
            {
                JObject ch = null;
                if (g != null && !g.Channels.TryGetValue(id, out ch)) continue;
                tabs.Add(ch == null ? new JObject { ["id"] = id, ["name"] = "\u2026" } : ChannelInfo(g, ch));
            }
            o["tabs"] = tabs;
            return o;
        }
    }

    // Text channels of the current server the dock can offer as tabs, in Discord's order.
    private JObject ChannelsObject()
    {
        lock (gate)
        {
            var g = CurrentGuild();
            if (g == null) return new JObject { ["guild"] = null, ["channels"] = new JArray() };
            var cats = g.Channels.Values.Where(c => (int)c["type"] == 4).ToDictionary(c => (string)c["id"], c => c);
            Func<JObject, int> pos = c => c["position"] != null ? (int)c["position"] : 0;
            var list = g.Channels.Values
                .Where(c => { int t = (int)c["type"]; return t == 0 || t == 5; })
                .OrderBy(c => { JObject p; string pid = (string)c["parent_id"]; return pid != null && cats.TryGetValue(pid, out p) ? pos(p) + 1 : 0; })
                .ThenBy(c => pos(c)).ThenBy(c => (string)c["id"]);
            var arr = new JArray();
            foreach (var c in list)
            {
                var info = ChannelInfo(g, c);
                JObject cat;
                string pid = (string)c["parent_id"];
                info["category"] = pid != null && cats.TryGetValue(pid, out cat) ? (string)cat["name"] : "";
                arr.Add(info);
            }
            return new JObject { ["guild"] = new JObject { ["id"] = g.Id, ["name"] = g.Name }, ["channels"] = arr };
        }
    }

    private JObject ChannelInfo(GuildCache g, JObject c)
    {
        long p = Permissions(g, c);
        bool thread = IsThread(c);
        return new JObject
        {
            ["id"] = (string)c["id"],
            ["name"] = (string)c["name"] ?? "",
            ["type"] = (int)c["type"],
            ["canRead"] = (p & PView) != 0 && (p & PHistory) != 0,
            ["canSend"] = (p & PView) != 0 && (p & (thread ? PSendThreads : PSend)) != 0,
            ["canAttach"] = (p & PAttach) != 0,
            ["nsfw"] = c["nsfw"] != null && (bool)c["nsfw"],
        };
    }

    // ------------------------------------------------------------ permissions

    private static bool IsThread(JObject c) { int t = (int)c["type"]; return t == 10 || t == 11 || t == 12; }

    // The bot's permissions in a channel, worked out the way Discord does.
    private long Permissions(GuildCache g, JObject channel)
    {
        string me = botUser == null ? "" : (string)botUser["id"];
        if (!string.IsNullOrEmpty(me) && g.OwnerId == me) return -1L;
        if (IsThread(channel))
        {
            JObject parent;
            if (!g.Channels.TryGetValue((string)channel["parent_id"] ?? "", out parent)) return 0;
            channel = parent;
        }
        long p = RolePerms(g, g.Id);
        foreach (string r in g.MyRoles) p |= RolePerms(g, r);
        if ((p & PAdmin) != 0) return -1L;
        var overwrites = channel["permission_overwrites"] as JArray ?? new JArray();
        long allow = 0, deny = 0;
        foreach (JObject o in overwrites)
            if ((string)o["id"] == g.Id) { deny |= ParsePerms(o["deny"]); allow |= ParsePerms(o["allow"]); }
        p = (p & ~deny) | allow;
        allow = 0; deny = 0;
        foreach (JObject o in overwrites)
            if ((int)o["type"] == 0 && g.MyRoles.Contains((string)o["id"])) { deny |= ParsePerms(o["deny"]); allow |= ParsePerms(o["allow"]); }
        p = (p & ~deny) | allow;
        foreach (JObject o in overwrites)
            if ((int)o["type"] == 1 && (string)o["id"] == me) p = (p & ~ParsePerms(o["deny"])) | ParsePerms(o["allow"]);
        return p;
    }

    private static long RolePerms(GuildCache g, string roleId)
    {
        JObject r;
        return g.Roles.TryGetValue(roleId, out r) ? ParsePerms(r["permissions"]) : 0;
    }

    private static long ParsePerms(JToken t)
    {
        long n;
        return t != null && long.TryParse(t.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out n) ? n : 0;
    }

    private GuildCache CurrentGuild()
    {
        GuildCache g;
        if (!string.IsNullOrEmpty(settings.GuildId) && guilds.TryGetValue(settings.GuildId, out g) && !g.Unavailable) return g;
        var usable = guilds.Values.Where(x => !x.Unavailable).ToList();
        return usable.Count == 1 ? usable[0] : null;
    }

    // --------------------------------------------------------------- gateway

    private void StartGateway()
    {
        StopGateway();
        if (retired) return;
        string t;
        lock (gate) t = token;
        if (string.IsNullOrEmpty(t)) { SetState("no-token", "No bot set up yet."); return; }
        var g = new Gateway();
        lock (gate) gw = g;
        Task.Run(() => GatewayLoop(g));
    }

    private void StopGateway()
    {
        Gateway g;
        lock (gate) { g = gw; gw = null; }
        if (g == null) return;
        try { g.Cts.Cancel(); } catch { }
        try { if (g.Ws != null) g.Ws.Abort(); } catch { }
    }

    private bool Current(Gateway g) { lock (gate) return gw == g && !g.Cts.IsCancellationRequested; }

    private async Task GatewayLoop(Gateway g)
    {
        int delay = 2;
        while (Current(g))
        {
            string why = null;
            try
            {
                SetState(g, g.SessionId == null ? "connecting" : "reconnecting", g.SessionId == null ? "Connecting to Discord\u2026" : "Reconnecting to Discord\u2026");
                if (await RunConnection(g)) delay = 2;
            }
            catch (FatalGatewayException ex)
            {
                CPH.LogWarn("[StreamDiscord] " + ex.Message);
                SetState(g, "error", ex.Message);
                return;
            }
            catch (Exception ex) { why = ex.Message; }
            if (!Current(g)) return;
            if (why != null) CPH.LogWarn("[StreamDiscord] connection dropped: " + why);
            SetState(g, "reconnecting", "Lost the connection to Discord. Trying again in " + delay + " seconds\u2026");
            try { await Task.Delay(TimeSpan.FromSeconds(delay + random.NextDouble()), g.Cts.Token); }
            catch { return; }
            delay = Math.Min(delay * 2, 60);
        }
    }

    // One websocket connection. Returns true if it got as far as READY/RESUMED; throws on errors.
    private async Task<bool> RunConnection(Gateway g)
    {
        using (var ws = new ClientWebSocket())
        {
            g.Ws = ws;
            bool resume = g.SessionId != null && g.ResumeUrl != null && g.Seq != null;
            string url = (resume ? g.ResumeUrl : GatewayUrl).TrimEnd('/') + "/?v=10&encoding=json";
            using (var connectCts = CancellationTokenSource.CreateLinkedTokenSource(g.Cts.Token))
            {
                connectCts.CancelAfter(20000);
                await ws.ConnectAsync(new Uri(url), connectCts.Token);
            }
            JObject hello = await ReceiveJson(ws, g.Cts.Token);
            if (hello == null || (int)hello["op"] != 10) throw new Exception("Discord didn't send its hello");
            int interval = (int)hello["d"]["heartbeat_interval"];

            using (var hbCts = CancellationTokenSource.CreateLinkedTokenSource(g.Cts.Token))
            {
                g.Acked = true;
                var heartbeat = Heartbeat(g, ws, interval, hbCts.Token);
                string t;
                lock (gate) t = token;
                if (resume)
                    await Send(g, ws, new JObject { ["op"] = 6, ["d"] = new JObject { ["token"] = t, ["session_id"] = g.SessionId, ["seq"] = g.Seq } });
                else
                    await Send(g, ws, new JObject
                    {
                        ["op"] = 2,
                        ["d"] = new JObject
                        {
                            ["token"] = t,
                            ["intents"] = Intents,
                            ["large_threshold"] = 250,
                            ["properties"] = new JObject { ["os"] = "windows", ["browser"] = "StreamTools", ["device"] = "StreamTools" },
                        },
                    });
                bool ready = false;
                try
                {
                    while (true)
                    {
                        JObject m = await ReceiveJson(ws, g.Cts.Token);
                        if (m == null) { HandleClose(g, ws); return ready; }
                        if (m["s"] != null && m["s"].Type == JTokenType.Integer) g.Seq = (long)m["s"];
                        switch ((int)m["op"])
                        {
                            case 0:
                                string type = (string)m["t"];
                                if (type == "READY" || type == "RESUMED") ready = true;
                                if (!Current(g)) return ready;
                                try { Dispatch(g, type, m["d"] as JObject); }
                                catch (Exception ex) { CPH.LogWarn("[StreamDiscord] couldn't handle " + type + ": " + ex.Message); }
                                break;
                            case 1:
                                await SendHeartbeat(g, ws);
                                break;
                            case 7: // Discord asks us to reconnect and resume
                                ws.Abort();
                                return ready;
                            case 9: // invalid session
                                if (!(m["d"] != null && m["d"].Type == JTokenType.Boolean && (bool)m["d"])) { g.SessionId = null; g.Seq = null; }
                                await Task.Delay(1000 + random.Next(4000), g.Cts.Token);
                                ws.Abort();
                                return ready;
                            case 11:
                                g.Acked = true;
                                break;
                        }
                    }
                }
                finally
                {
                    hbCts.Cancel();
                    try { await heartbeat; } catch { }
                }
            }
        }
    }

    private async Task Heartbeat(Gateway g, ClientWebSocket ws, int interval, CancellationToken ct)
    {
        try
        {
            await Task.Delay((int)(interval * random.NextDouble()), ct);
            while (!ct.IsCancellationRequested)
            {
                if (!g.Acked)
                {
                    // No answer to the last heartbeat: the connection is dead even if it looks open.
                    CPH.LogWarn("[StreamDiscord] Discord stopped answering; reconnecting");
                    ws.Abort();
                    return;
                }
                g.Acked = false;
                await SendHeartbeat(g, ws);
                await Task.Delay(interval, ct);
            }
        }
        catch { }
    }

    private Task SendHeartbeat(Gateway g, ClientWebSocket ws)
    {
        return Send(g, ws, new JObject { ["op"] = 1, ["d"] = g.Seq == null ? null : (JToken)g.Seq.Value });
    }

    private async Task Send(Gateway g, ClientWebSocket ws, JObject msg)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(msg.ToString(Formatting.None));
        await g.SendLock.WaitAsync();
        try { await ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, g.Cts.Token); }
        finally { g.SendLock.Release(); }
    }

    // Next message, or null when Discord closed the connection.
    private static async Task<JObject> ReceiveJson(ClientWebSocket ws, CancellationToken ct)
    {
        var buf = new byte[16384];
        using (var ms = new MemoryStream())
        {
            while (true)
            {
                var r = await ws.ReceiveAsync(new ArraySegment<byte>(buf), ct);
                if (r.MessageType == WebSocketMessageType.Close) return null;
                ms.Write(buf, 0, r.Count);
                if (ms.Length > 64 * 1024 * 1024) throw new Exception("message from Discord too large");
                if (r.EndOfMessage) break;
            }
            return (JObject)ParseJson(Encoding.UTF8.GetString(ms.ToArray()));
        }
    }

    // What a close from Discord means. Throws for the ones that retrying can't fix.
    private void HandleClose(Gateway g, ClientWebSocket ws)
    {
        int code = ws.CloseStatus.HasValue ? (int)ws.CloseStatus.Value : 0;
        switch (code)
        {
            case 4004:
                throw new FatalGatewayException("Discord rejected the bot token. It may have been reset in the Developer Portal. Set the bot up again with a new token.");
            case 4014:
                throw new FatalGatewayException("Discord won't let the bot read members or messages. In the Developer Portal open your app > Bot, switch on Server Members Intent and Message Content Intent, click Save Changes, then click Reconnect.");
            case 4010: case 4011: case 4012: case 4013:
                throw new FatalGatewayException("Discord refused the connection (" + code + ": " + ws.CloseStatusDescription + "). Updating Stream Tools may fix this.");
            case 4007: case 4009:
                g.SessionId = null;
                g.Seq = null;
                break;
        }
    }

    // ---------------------------------------------------------------- events

    private void Dispatch(Gateway g, string type, JObject d)
    {
        if (d == null) return;
        bool changed = true;
        lock (gate)
        {
            GuildCache guild;
            string gid = (string)d["guild_id"];
            switch (type)
            {
                case "READY":
                    g.SessionId = (string)d["session_id"];
                    g.ResumeUrl = (string)d["resume_gateway_url"];
                    botUser = d["user"] as JObject;
                    var app = d["application"] as JObject;
                    if (app != null)
                    {
                        appId = (string)app["id"] ?? appId;
                        if (app["flags"] != null) appFlags = (long)app["flags"];
                    }
                    guilds.Clear();
                    syncedGuild = "";
                    foreach (JObject x in d["guilds"] as JArray ?? new JArray())
                        guilds[(string)x["id"]] = new GuildCache { Id = (string)x["id"], Unavailable = true };
                    SetStateLocked("connected", "Connected");
                    CPH.LogInfo("[StreamDiscord] connected as " + (string)botUser["username"] + " (" + guilds.Count + " server(s))");
                    break;

                case "RESUMED":
                    SetStateLocked("connected", "Connected");
                    break;

                case "GUILD_CREATE":
                    if (d["unavailable"] != null && (bool)d["unavailable"]) break;
                    guilds[(string)d["id"]] = BuildGuild(d);
                    StartJoinSync();
                    break;

                case "GUILD_UPDATE":
                    if (guilds.TryGetValue((string)d["id"], out guild))
                    {
                        guild.Name = (string)d["name"] ?? guild.Name;
                        guild.Icon = (string)d["icon"] ?? "";
                        guild.OwnerId = (string)d["owner_id"] ?? guild.OwnerId;
                        if (d["premium_tier"] != null) guild.BoostTier = (int)d["premium_tier"];
                        foreach (JObject r in d["roles"] as JArray ?? new JArray()) guild.Roles[(string)r["id"]] = r;
                    }
                    break;

                case "GUILD_DELETE":
                    if (d["unavailable"] != null && (bool)d["unavailable"]) { if (guilds.TryGetValue((string)d["id"], out guild)) guild.Unavailable = true; }
                    else guilds.Remove((string)d["id"]); // the bot was removed from the server
                    break;

                case "CHANNEL_CREATE": case "CHANNEL_UPDATE": case "THREAD_CREATE": case "THREAD_UPDATE":
                    if (gid != null && guilds.TryGetValue(gid, out guild)) guild.Channels[(string)d["id"]] = d;
                    break;

                case "CHANNEL_DELETE": case "THREAD_DELETE":
                    if (gid != null && guilds.TryGetValue(gid, out guild)) guild.Channels.Remove((string)d["id"]);
                    break;

                case "THREAD_LIST_SYNC":
                    if (gid != null && guilds.TryGetValue(gid, out guild))
                        foreach (JObject t in d["threads"] as JArray ?? new JArray()) guild.Channels[(string)t["id"]] = t;
                    break;

                case "GUILD_ROLE_CREATE": case "GUILD_ROLE_UPDATE":
                    if (gid != null && guilds.TryGetValue(gid, out guild) && d["role"] is JObject) guild.Roles[(string)d["role"]["id"]] = (JObject)d["role"];
                    break;

                case "GUILD_ROLE_DELETE":
                    if (gid != null && guilds.TryGetValue(gid, out guild)) { guild.Roles.Remove((string)d["role_id"]); guild.MyRoles.Remove((string)d["role_id"]); }
                    break;

                case "GUILD_MEMBER_UPDATE":
                    changed = false;
                    if (gid != null && guilds.TryGetValue(gid, out guild) && d["user"] != null)
                    {
                        string uid = (string)d["user"]["id"];
                        guild.Members[uid] = d;
                        if (botUser != null && uid == (string)botUser["id"])
                        {
                            guild.MyRoles = (d["roles"] as JArray ?? new JArray()).Select(x => (string)x).ToList();
                            changed = true;
                        }
                    }
                    break;

                case "GUILD_MEMBER_ADD":
                    if (gid != null && guilds.TryGetValue(gid, out guild))
                    {
                        guild.MemberCount++;
                        if (d["user"] != null) guild.Members[(string)d["user"]["id"]] = d;
                        var cur = CurrentGuild();
                        if (cur != null && cur.Id == gid && d["user"] is JObject && !(d["user"]["bot"] != null && (bool)d["user"]["bot"]))
                        {
                            var e = AddJoin(guild, d, joins.FirstSyncDone ? "pending" : "history", true);
                            if (e != null)
                            {
                                SaveJoins();
                                Broadcast("join", JObject.FromObject(e));
                                Broadcast("joins", JoinsObject());
                            }
                        }
                    }
                    break;

                case "GUILD_MEMBER_REMOVE":
                    if (gid != null && guilds.TryGetValue(gid, out guild))
                    {
                        guild.MemberCount = Math.Max(0, guild.MemberCount - 1);
                        if (d["user"] != null)
                        {
                            string uid = (string)d["user"]["id"];
                            guild.Members.Remove(uid);
                            var cur = CurrentGuild();
                            if (cur != null && cur.Id == gid)
                            {
                                var last = joins.Joins.Where(x => x.UserId == uid && x.LeftAt == null).OrderByDescending(x => x.JoinedAt).FirstOrDefault();
                                if (last != null) { last.LeftAt = DateTime.UtcNow.ToString("o"); SaveJoins(); Broadcast("joins", JoinsObject()); }
                            }
                        }
                    }
                    break;

                case "MESSAGE_CREATE": case "MESSAGE_UPDATE":
                    changed = false;
                    guild = CurrentGuild();
                    if (type == "MESSAGE_UPDATE" && onAir != null && (string)onAir["message"]["id"] == (string)d["id"] && d["content"] != null
                        && (string)d["content"] != (string)onAir["message"]["content"])
                    {
                        // The stream keeps the version the operator chose; the dock offers the new one.
                        onAir["editedSince"] = true;
                        Broadcast("onAir", OnAirObject(null));
                    }
                    if (guild == null || gid != guild.Id || !settings.Tabs.Contains((string)d["channel_id"] ?? "")) break;
                    // Keep names fresh: messages carry the poster's member info.
                    if (d["member"] is JObject && d["author"] is JObject)
                    {
                        var mem = (JObject)d["member"].DeepClone();
                        mem["user"] = d["author"];
                        guild.Members[(string)d["author"]["id"]] = mem;
                    }
                    if (d["author"] == null)
                    {
                        // A partial update (Discord added a link preview): fetch the whole message.
                        string cid = (string)d["channel_id"], mid = (string)d["id"];
                        Task.Run(() => RefetchMessage(cid, mid));
                        break;
                    }
                    Broadcast("message", new JObject { ["op"] = type == "MESSAGE_CREATE" ? "create" : "update", ["message"] = NormalizeMessage(guild, d) });
                    break;

                case "MESSAGE_DELETE": case "MESSAGE_DELETE_BULK":
                    changed = false;
                    guild = CurrentGuild();
                    var ids = d["ids"] as JArray ?? new JArray((string)d["id"]);
                    var gone = new HashSet<string>(ids.Select(x => (string)x));
                    // Deleted in Discord: never keep it on stream or in the queue.
                    if (onAir != null && gone.Contains((string)onAir["message"]["id"]))
                    {
                        onAir = null;
                        Broadcast("onAir", OnAirObject("The post on stream was deleted in Discord, so it was taken off."));
                    }
                    if (queue.RemoveAll(q => gone.Contains((string)q["message"]["id"])) > 0) { SaveQueue(); Broadcast("queue", QueueObject()); }
                    if (guild == null || gid != guild.Id || !settings.Tabs.Contains((string)d["channel_id"] ?? "")) break;
                    Broadcast("messageDelete", new JObject { ["channel"] = (string)d["channel_id"], ["ids"] = ids });
                    break;

                default:
                    changed = false;
                    break;
            }
            if (changed) statusDirty = true;
        }
    }

    private GuildCache BuildGuild(JObject d)
    {
        var g = new GuildCache
        {
            Id = (string)d["id"],
            Name = (string)d["name"] ?? "",
            Icon = (string)d["icon"] ?? "",
            OwnerId = (string)d["owner_id"] ?? "",
            MemberCount = d["member_count"] != null ? (int)d["member_count"] : 0,
            BoostTier = d["premium_tier"] != null ? (int)d["premium_tier"] : 0,
        };
        foreach (JObject r in d["roles"] as JArray ?? new JArray()) g.Roles[(string)r["id"]] = r;
        foreach (JObject c in d["channels"] as JArray ?? new JArray()) { c["guild_id"] = g.Id; g.Channels[(string)c["id"]] = c; }
        foreach (JObject c in d["threads"] as JArray ?? new JArray()) { c["guild_id"] = g.Id; g.Channels[(string)c["id"]] = c; }
        string me = botUser == null ? "" : (string)botUser["id"];
        foreach (JObject m in d["members"] as JArray ?? new JArray())
        {
            if (m["user"] == null) continue;
            string uid = (string)m["user"]["id"];
            g.Members[uid] = m;
            if (uid == me) g.MyRoles = (m["roles"] as JArray ?? new JArray()).Select(x => (string)x).ToList();
        }
        return g;
    }

    private async Task RefetchMessage(string channelId, string messageId)
    {
        try
        {
            var m = (JObject)await Rest(HttpMethod.Get, "/channels/" + channelId + "/messages/" + messageId);
            JObject n;
            lock (gate)
            {
                var g = CurrentGuild();
                if (g == null) return;
                n = NormalizeMessage(g, m);
            }
            Broadcast("message", new JObject { ["op"] = "update", ["message"] = n });
        }
        catch (Exception ex) { CPH.LogWarn("[StreamDiscord] couldn't refresh an edited message: " + ex.Message); }
    }

    // ---------------------------------------------------------------- joins

    // Records a member's join unless it's already known. Call with gate held.
    private JoinEntry AddJoin(GuildCache g, JObject member, string status, bool live)
    {
        var user = member["user"] as JObject;
        if (user == null) return null;
        string uid = (string)user["id"] ?? "";
        string joinedAt = (string)member["joined_at"] ?? DateTime.UtcNow.ToString("o");
        string key = uid + "@" + joinedAt;
        if (joins.Joins.Any(x => x.Key == key)) return null;
        var p = Person(g, user, member);
        var e = new JoinEntry
        {
            Key = key, UserId = uid, Name = (string)p["name"], Username = (string)user["username"] ?? "",
            Avatar = (string)p["avatar"], JoinedAt = joinedAt, Status = status, Live = live,
        };
        joins.Joins.Add(e);
        if (joins.Joins.Count > MaxJoins) joins.Joins.RemoveRange(0, joins.Joins.Count - MaxJoins);
        return e;
    }

    // Once per connection: compare Discord's member list with the saved joins, so people who joined
    // (or left) while Streamer.bot wasn't running are caught. The very first time, everyone already
    // in the server goes into the list as history instead of waiting for approval.
    private void StartJoinSync()
    {
        var g = CurrentGuild();
        if (g == null || syncedGuild == g.Id) return;
        syncedGuild = g.Id;
        string gid = g.Id;
        Task.Run(async () =>
        {
            try
            {
                var members = new List<JObject>();
                string after = "0";
                for (int page = 0; page < 100; page++)
                {
                    var batch = (JArray)await Rest(HttpMethod.Get, "/guilds/" + gid + "/members?limit=1000&after=" + after);
                    foreach (JObject m in batch) members.Add(m);
                    if (batch.Count < 1000) break;
                    after = (string)batch.Last["user"]["id"];
                }
                int added = 0, left = 0;
                lock (gate)
                {
                    GuildCache cur;
                    if (!guilds.TryGetValue(gid, out cur)) return;
                    if (joins.GuildId != gid)
                    {
                        // A different server than last time: start its list fresh.
                        joins = new JoinStore { GuildId = gid };
                    }
                    bool first = !joins.FirstSyncDone;
                    var here = new HashSet<string>();
                    foreach (var m in members.OrderBy(x => (string)x["joined_at"]))
                    {
                        var u = m["user"] as JObject;
                        if (u == null || (u["bot"] != null && (bool)u["bot"])) continue;
                        here.Add((string)u["id"]);
                        if (AddJoin(cur, m, first ? "history" : "pending", false) != null) added++;
                    }
                    foreach (var e in joins.Joins.Where(x => x.LeftAt == null && !here.Contains(x.UserId))) { e.LeftAt = DateTime.UtcNow.ToString("o"); left++; }
                    joins.Joins.Sort((x, y) => string.CompareOrdinal(x.JoinedAt, y.JoinedAt));
                    joins.FirstSyncDone = true;
                    SaveJoins();
                    CPH.LogInfo("[StreamDiscord] member list checked: " + members.Count + " members, " + added + (first ? " added to the join history" : " new since last time") + ", " + left + " left");
                }
                Broadcast("joins", JoinsObject());
            }
            catch (Exception ex)
            {
                lock (gate) syncedGuild = "";
                CPH.LogWarn("[StreamDiscord] couldn't read the member list: " + ex.Message);
            }
        });
    }

    private JObject JoinsObject()
    {
        lock (gate)
        {
            var list = new JArray(joins.Joins.AsEnumerable().Reverse().Take(2000).Select(x => JObject.FromObject(x)));
            return new JObject { ["joins"] = list, ["pending"] = joins.Joins.Count(x => x.Status == "pending"), ["total"] = joins.Joins.Count, ["ready"] = joins.FirstSyncDone, ["alert"] = alertEntry };
        }
    }

    private string JoinsPath { get { return Path.Combine(dataDir, "joins.json"); } }

    private void LoadJoins()
    {
        try { if (File.Exists(JoinsPath)) joins = JsonConvert.DeserializeObject<JoinStore>(File.ReadAllText(JoinsPath), JsonOpts) ?? new JoinStore(); }
        catch (Exception ex)
        {
            CPH.LogWarn("[StreamDiscord] joins.json unreadable; kept as joins.json.bad and starting fresh: " + ex.Message);
            try { File.Copy(JoinsPath, JoinsPath + ".bad", true); } catch { }
            joins = new JoinStore();
        }
        if (joins.Joins == null) joins.Joins = new List<JoinEntry>();
    }

    private void SaveJoins()
    {
        try
        {
            string tmp = JoinsPath + ".tmp";
            File.WriteAllText(tmp, JsonConvert.SerializeObject(joins, Formatting.Indented));
            File.Copy(tmp, JoinsPath, true);
            File.Delete(tmp);
        }
        catch (Exception ex) { CPH.LogWarn("[StreamDiscord] couldn't save the join list: " + ex.Message); }
    }

    // ------------------------------------------------------------- on air

    // A message (and optionally one picture of it) ready for the overlay, or null after telling the dock why not.
    private async Task<JObject> FetchItem(string channelId, string messageId, string pick, string requestId)
    {
        if (!Regex.IsMatch(channelId, @"^\d{1,20}$") || !Regex.IsMatch(messageId, @"^\d{1,20}$"))
        {
            Broadcast("error", JToken.FromObject("That message can't be found."), requestId);
            return null;
        }
        GuildCache g;
        string channelName;
        lock (gate)
        {
            g = CurrentGuild();
            JObject ch;
            if (g == null || !g.Channels.TryGetValue(channelId, out ch)) { Broadcast("error", JToken.FromObject("That channel isn't in your server (any more)."), requestId); return null; }
            channelName = (string)ch["name"] ?? "";
        }
        JObject raw;
        try { raw = (JObject)await Rest(HttpMethod.Get, "/channels/" + channelId + "/messages/" + messageId); }
        catch (DiscordApiException ex) when (ex.Status == 404)
        {
            Broadcast("error", JToken.FromObject("That message was deleted in Discord."), requestId);
            return null;
        }
        JObject msg;
        lock (gate) msg = NormalizeMessage(g, raw);
        msg["channelName"] = channelName;
        if (!string.IsNullOrEmpty(pick) && !HasPicture(msg, pick))
        {
            Broadcast("error", JToken.FromObject("That picture isn't in the message any more."), requestId);
            return null;
        }
        return new JObject
        {
            ["key"] = messageId + (string.IsNullOrEmpty(pick) ? "" : ":" + pick),
            ["message"] = msg,
            ["pick"] = string.IsNullOrEmpty(pick) ? null : pick,
            ["at"] = DateTime.UtcNow.ToString("o"),
        };
    }

    // pick is an attachment id, or "e<n>" for the picture of the message's n-th link preview.
    private static bool HasPicture(JObject msg, string pick)
    {
        if (pick.StartsWith("e"))
        {
            int n;
            var embeds = (JArray)msg["embeds"];
            return int.TryParse(pick.Substring(1), out n) && n >= 0 && n < embeds.Count
                && (embeds[n]["image"] is JObject || embeds[n]["thumbnail"] is JObject);
        }
        return ((JArray)msg["attachments"]).Any(x => (string)x["id"] == pick && ((string)x["type"] ?? "").StartsWith("image/"));
    }

    private static string ValidLayout(string l)
    {
        return l == "auto" || l == "post" || l == "card" || l == "image" || l == "imageName" ? l : null;
    }

    private static OverlayLook TidyLook(OverlayLook o)
    {
        var d = new OverlayLook();
        if (o.Style == "dark" || o.Style == "light" || o.Style == "glass") d.Style = o.Style;
        if (o.Accent != null && Regex.IsMatch(o.Accent, "^#[0-9a-fA-F]{6}$")) d.Accent = o.Accent;
        d.TextScale = Math.Max(0.6, Math.Min(2.0, o.TextScale <= 0 ? 1 : o.TextScale));
        if (new[] { "center", "left", "right", "top", "bottom" }.Contains(o.Position)) d.Position = o.Position;
        d.MaxWidth = Math.Max(30, Math.Min(100, o.MaxWidth));
        d.ShowAvatar = o.ShowAvatar;
        d.ShowChannel = o.ShowChannel;
        d.ShowTime = o.ShowTime;
        d.HideSpoilers = o.HideSpoilers;
        d.Layout = ValidLayout(o.Layout) ?? "auto";
        if (!string.IsNullOrWhiteSpace(o.JoinTitle)) d.JoinTitle = o.JoinTitle.Trim().Length > 60 ? o.JoinTitle.Trim().Substring(0, 60) : o.JoinTitle.Trim();
        if (o.JoinText != null) d.JoinText = o.JoinText.Trim().Length > 80 ? o.JoinText.Trim().Substring(0, 80) : o.JoinText.Trim();
        d.JoinSeconds = Math.Max(3, Math.Min(30, o.JoinSeconds <= 0 ? 8 : o.JoinSeconds));
        return d;
    }

    private JObject OnAirObject(string note)
    {
        lock (gate)
        {
            var o = new JObject { ["item"] = onAir == null ? null : onAir.DeepClone(), ["look"] = JObject.FromObject(settings.Overlay) };
            if (note != null) o["note"] = note;
            return o;
        }
    }

    private JObject QueueObject()
    {
        lock (gate) return new JObject { ["items"] = new JArray(queue.Select(q => q.DeepClone())), ["onAir"] = onAir == null ? null : (string)onAir["key"] };
    }

    // ------------------------------------------------------------- messages

    private static readonly Regex UserMention = new Regex(@"<@!?(\d+)>"), RoleMention = new Regex(@"<@&(\d+)>"), ChannelMention = new Regex(@"<#(\d+)>");

    // A message in the shape the dock and overlay use. Everything in it is still untrusted text:
    // the pages put it on screen with textContent, never as HTML.
    private JObject NormalizeMessage(GuildCache g, JObject m)
    {
        var author = m["author"] as JObject ?? new JObject();
        string aid = (string)author["id"] ?? "";
        JObject member = m["member"] as JObject;
        if (member == null) g.Members.TryGetValue(aid, out member);
        var o = new JObject
        {
            ["id"] = (string)m["id"],
            ["channel"] = (string)m["channel_id"],
            ["type"] = m["type"] != null ? (int)m["type"] : 0,
            ["ts"] = (string)m["timestamp"],
            ["edited"] = (string)m["edited_timestamp"],
            ["author"] = Person(g, author, member),
            ["content"] = (string)m["content"] ?? "",
            ["attachments"] = new JArray((m["attachments"] as JArray ?? new JArray()).Select(x => Attachment((JObject)x))),
            ["embeds"] = new JArray((m["embeds"] as JArray ?? new JArray()).Select(x => Embed((JObject)x))),
            ["stickers"] = new JArray((m["sticker_items"] as JArray ?? new JArray()).Where(x => (int)x["format_type"] != 3).Select(x => new JObject
            {
                ["name"] = (string)x["name"],
                ["url"] = "https://media.discordapp.net/stickers/" + (string)x["id"] + ((int)x["format_type"] == 4 ? ".gif" : ".png") + "?size=160",
            })),
        };

        // Names for <@id>, <@&id> and <#id> in the text.
        string content = (string)o["content"];
        var users = new JObject();
        foreach (JObject u in m["mentions"] as JArray ?? new JArray())
        {
            JObject um = u["member"] as JObject;
            if (um == null) g.Members.TryGetValue((string)u["id"] ?? "", out um);
            users[(string)u["id"]] = DisplayName(u, um);
        }
        foreach (Match x in UserMention.Matches(content))
        {
            string id = x.Groups[1].Value;
            JObject um;
            if (users[id] == null && g.Members.TryGetValue(id, out um) && um["user"] is JObject) users[id] = DisplayName((JObject)um["user"], um);
        }
        var roles = new JObject();
        foreach (Match x in RoleMention.Matches(content))
        {
            JObject r;
            if (g.Roles.TryGetValue(x.Groups[1].Value, out r)) roles[x.Groups[1].Value] = new JObject { ["name"] = (string)r["name"], ["color"] = ColorHex(r["color"]) };
        }
        var chans = new JObject();
        foreach (Match x in ChannelMention.Matches(content))
        {
            JObject c;
            if (g.Channels.TryGetValue(x.Groups[1].Value, out c)) chans[x.Groups[1].Value] = (string)c["name"];
        }
        o["names"] = new JObject { ["users"] = users, ["roles"] = roles, ["channels"] = chans };

        var re = m["referenced_message"] as JObject;
        if (re != null)
        {
            var ra = re["author"] as JObject ?? new JObject();
            JObject rm;
            g.Members.TryGetValue((string)ra["id"] ?? "", out rm);
            string text = (string)re["content"] ?? "";
            o["reply"] = new JObject
            {
                ["id"] = (string)re["id"],
                ["name"] = DisplayName(ra, rm),
                ["text"] = text.Length > 140 ? text.Substring(0, 140) + "\u2026" : text,
                ["image"] = (re["attachments"] as JArray ?? new JArray()).Count > 0,
            };
        }
        return o;
    }

    private JObject Person(GuildCache g, JObject user, JObject member)
    {
        string id = (string)user["id"] ?? "";
        string avatar = member != null && !string.IsNullOrEmpty((string)member["avatar"])
            ? "https://cdn.discordapp.com/guilds/" + g.Id + "/users/" + id + "/avatars/" + (string)member["avatar"] + ".png?size=64"
            : AvatarUrl(user);
        string color = null;
        if (member != null)
        {
            int best = -1;
            foreach (JToken rid in member["roles"] as JArray ?? new JArray())
            {
                JObject r;
                if (!g.Roles.TryGetValue((string)rid, out r) || r["color"] == null || (int)r["color"] == 0) continue;
                int pos = r["position"] != null ? (int)r["position"] : 0;
                if (pos > best) { best = pos; color = ColorHex(r["color"]); }
            }
        }
        return new JObject
        {
            ["id"] = id,
            ["name"] = DisplayName(user, member),
            ["username"] = (string)user["username"] ?? "",
            ["avatar"] = avatar,
            ["color"] = color,
            ["bot"] = user["bot"] != null && (bool)user["bot"],
        };
    }

    private static string DisplayName(JObject user, JObject member)
    {
        string nick = member == null ? null : (string)member["nick"];
        if (!string.IsNullOrEmpty(nick)) return nick;
        string global = (string)user["global_name"];
        return !string.IsNullOrEmpty(global) ? global : (string)user["username"] ?? "Unknown";
    }

    private static JObject Attachment(JObject a)
    {
        string name = (string)a["filename"] ?? "file";
        return new JObject
        {
            ["id"] = (string)a["id"],
            ["name"] = name,
            ["url"] = (string)a["url"],
            ["proxy"] = (string)a["proxy_url"],
            ["type"] = (string)a["content_type"] ?? "",
            ["w"] = a["width"], ["h"] = a["height"],
            ["size"] = a["size"],
            ["spoiler"] = name.StartsWith("SPOILER_", StringComparison.Ordinal),
            ["desc"] = (string)a["description"],
        };
    }

    private static JObject Embed(JObject e)
    {
        Func<JToken, JObject> media = t =>
        {
            var x = t as JObject;
            if (x == null) return null;
            return new JObject { ["url"] = (string)x["proxy_url"] ?? (string)x["url"], ["w"] = x["width"], ["h"] = x["height"] };
        };
        var o = new JObject
        {
            ["type"] = (string)e["type"] ?? "rich",
            ["url"] = (string)e["url"],
            ["title"] = (string)e["title"],
            ["description"] = (string)e["description"],
            ["color"] = e["color"] != null ? ColorHex(e["color"]) : null,
            ["provider"] = e["provider"] != null ? (string)e["provider"]["name"] : null,
            ["author"] = e["author"] != null ? (string)e["author"]["name"] : null,
            ["footer"] = e["footer"] != null ? (string)e["footer"]["text"] : null,
            ["thumbnail"] = media(e["thumbnail"]),
            ["image"] = media(e["image"]),
            ["video"] = media(e["video"]),
        };
        var fields = e["fields"] as JArray;
        if (fields != null) o["fields"] = new JArray(fields.Select(f => new JObject { ["name"] = (string)f["name"], ["value"] = (string)f["value"] }));
        return o;
    }

    private static string ColorHex(JToken c)
    {
        int n = c == null || c.Type != JTokenType.Integer ? 0 : (int)c;
        return n == 0 ? null : "#" + n.ToString("x6");
    }

    private string BotName()
    {
        lock (gate) return botUser == null ? "your bot" : ((string)botUser["global_name"] ?? (string)botUser["username"]);
    }

    // Discord's per-message upload limit by boost level (free and level 1: 10 MB, 2: 50 MB, 3: 100 MB).
    private static long UploadLimit(GuildCache g)
    {
        int tier = g == null ? 0 : g.BoostTier;
        return (tier >= 3 ? 100L : tier == 2 ? 50L : 10L) * 1024 * 1024;
    }

    private static string SafeFileName(string name)
    {
        string n = Regex.Replace(name ?? "", @"[^\w.\- ]", "_").Trim();
        if (n.Length == 0) n = "file";
        return n.Length > 100 ? n.Substring(n.Length - 100) : n;
    }

    // A message with files: payload_json + files[n]. Discord answers 413 when they're too big.
    private async Task<JToken> RestMultipart(string path, JObject body, List<KeyValuePair<Upload, byte[]>> files)
    {
        string t;
        lock (gate) t = token;
        for (int attempt = 0; ; attempt++)
        {
            using (var form = new MultipartFormDataContent())
            using (var req = new HttpRequestMessage(HttpMethod.Post, ApiBase + path))
            {
                form.Add(new StringContent(body.ToString(Formatting.None), Encoding.UTF8, "application/json"), "payload_json");
                for (int i = 0; i < files.Count; i++)
                {
                    var part = new ByteArrayContent(files[i].Value);
                    string type = files[i].Key.Type;
                    part.Headers.ContentType = new MediaTypeHeaderValue(string.IsNullOrEmpty(type) || !Regex.IsMatch(type, @"^[\w.+-]+/[\w.+-]+$") ? "application/octet-stream" : type);
                    form.Add(part, "files[" + i + "]", SafeFileName(files[i].Key.Name));
                }
                req.Headers.Authorization = new AuthenticationHeaderValue("Bot", t);
                req.Content = form;
                using (var res = await http.SendAsync(req))
                {
                    string text = await res.Content.ReadAsStringAsync();
                    int status = (int)res.StatusCode;
                    if (status == 429 && attempt < 3)
                    {
                        double wait = 1;
                        try { wait = (double)JObject.Parse(text)["retry_after"]; } catch { }
                        await Task.Delay(TimeSpan.FromSeconds(Math.Min(Math.Max(wait, 0.1), 30)));
                        continue;
                    }
                    if (status >= 200 && status < 300) return ParseJson(text);
                    if (status == 413) throw new DiscordApiException(413, 0, "Discord says the files are too big for this server.");
                    string message = res.ReasonPhrase;
                    try { message = (string)JObject.Parse(text)["message"] ?? message; } catch { }
                    throw new DiscordApiException(status, 0, "Discord said: " + message + " (" + status + ")");
                }
            }
        }
    }

    // ------------------------------------------------------------------ REST

    // Calls Discord's REST API with the bot token (or another token being checked).
    // Waits and retries when Discord says to slow down.
    private async Task<JToken> Rest(HttpMethod method, string path, JToken body = null, string withToken = null)
    {
        string t = withToken;
        if (t == null) lock (gate) t = token;
        if (string.IsNullOrEmpty(t)) throw new Exception("No bot is set up yet.");
        for (int attempt = 0; ; attempt++)
        {
            using (var req = new HttpRequestMessage(method, ApiBase + path))
            {
                req.Headers.Authorization = new AuthenticationHeaderValue("Bot", t);
                if (body != null) req.Content = new StringContent(body.ToString(Formatting.None), Encoding.UTF8, "application/json");
                using (var res = await http.SendAsync(req))
                {
                    string text = await res.Content.ReadAsStringAsync();
                    int status = (int)res.StatusCode;
                    if (status == 429 && attempt < 3)
                    {
                        double wait = 1;
                        try { wait = (double)JObject.Parse(text)["retry_after"]; } catch { }
                        await Task.Delay(TimeSpan.FromSeconds(Math.Min(Math.Max(wait, 0.1), 30)));
                        continue;
                    }
                    if (status >= 200 && status < 300) return string.IsNullOrEmpty(text) ? null : ParseJson(text);
                    int code = 0;
                    string message = res.ReasonPhrase;
                    try { var j = JObject.Parse(text); code = j["code"] != null ? (int)j["code"] : 0; message = (string)j["message"] ?? message; } catch { }
                    throw new DiscordApiException(status, code, "Discord said: " + message + " (" + status + ")");
                }
            }
        }
    }

    // -------------------------------------------------------------- storage

    private string TokenPath { get { return Path.Combine(dataDir, "token.bin"); } }
    private string SettingsPath { get { return Path.Combine(dataDir, "settings.json"); } }

    private string LoadToken()
    {
        if (!File.Exists(TokenPath)) return null;
        try { return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(TokenPath), TokenEntropy, DataProtectionScope.CurrentUser)); }
        catch (Exception ex)
        {
            // Saved by another Windows user, or copied from another PC.
            CPH.LogWarn("[StreamDiscord] the saved bot token can't be read on this PC/user (" + ex.GetType().Name + "); set the bot up again");
            return null;
        }
    }

    private void SaveToken(string t)
    {
        byte[] enc = ProtectedData.Protect(Encoding.UTF8.GetBytes(t), TokenEntropy, DataProtectionScope.CurrentUser);
        string tmp = TokenPath + ".tmp";
        File.WriteAllBytes(tmp, enc);
        File.Copy(tmp, TokenPath, true);
        File.Delete(tmp);
    }

    private string QueuePath { get { return Path.Combine(dataDir, "queue.json"); } }

    private void LoadQueue()
    {
        try { if (File.Exists(QueuePath)) queue = JsonConvert.DeserializeObject<List<JObject>>(File.ReadAllText(QueuePath), RawJson) ?? new List<JObject>(); }
        catch (Exception ex) { CPH.LogWarn("[StreamDiscord] queue.json unreadable, starting empty: " + ex.Message); queue = new List<JObject>(); }
        queue.RemoveAll(q => q == null || q["key"] == null || !(q["message"] is JObject));
    }

    private void SaveQueue()
    {
        try
        {
            string tmp = QueuePath + ".tmp";
            File.WriteAllText(tmp, JsonConvert.SerializeObject(queue));
            File.Copy(tmp, QueuePath, true);
            File.Delete(tmp);
        }
        catch (Exception ex) { CPH.LogWarn("[StreamDiscord] couldn't save the queue: " + ex.Message); }
    }

    private void LoadSettings()
    {
        if (File.Exists(SettingsPath))
        {
            try { settings = JsonConvert.DeserializeObject<DiscordSettings>(File.ReadAllText(SettingsPath), JsonOpts) ?? new DiscordSettings(); }
            catch (Exception ex) { CPH.LogWarn("[StreamDiscord] settings.json unreadable, using defaults: " + ex.Message); settings = new DiscordSettings(); }
        }
        if (settings.Tabs == null) settings.Tabs = new List<string>();
        if (settings.GuildId == null) settings.GuildId = "";
        settings.Overlay = TidyLook(settings.Overlay ?? new OverlayLook());
    }

    private void SaveSettings()
    {
        string tmp = SettingsPath + ".tmp";
        File.WriteAllText(tmp, JsonConvert.SerializeObject(settings, Formatting.Indented));
        File.Copy(tmp, SettingsPath, true);
        File.Delete(tmp);
    }

    // --------------------------------------------------------------- helpers

    private void SetState(string s, string detail)
    {
        lock (gate) SetStateLocked(s, detail);
    }

    // Ignored when it comes from a gateway run that has been replaced.
    private void SetState(Gateway g, string s, string detail)
    {
        lock (gate) { if (gw == g) SetStateLocked(s, detail); }
    }

    private void SetStateLocked(string s, string detail)
    {
        if (state == s && stateDetail == detail) return;
        state = s;
        stateDetail = detail ?? "";
        statusDirty = true;
    }

    private void FlushStatus()
    {
        bool send, alertOver;
        lock (gate)
        {
            send = statusDirty;
            statusDirty = false;
            alertOver = alertEntry != null && DateTime.UtcNow >= alertUntil;
        }
        if (send) Broadcast("status", StatusObject());
        if (alertOver) { HideAlert(); Broadcast("joins", JoinsObject()); }
    }

    private void HideAlert()
    {
        string was;
        lock (gate) { was = alertEntry; alertEntry = null; }
        Broadcast("joinAlertHide", new JObject { ["entry"] = was });
    }

    private void Broadcast(string type, JToken data, string requestId = null)
    {
        var msg = new JObject { ["source"] = WsSource, ["type"] = type, ["data"] = data };
        if (!string.IsNullOrEmpty(requestId)) msg["requestId"] = requestId;
        try { CPH.WebsocketBroadcastJson(msg.ToString(Formatting.None)); } catch { }
    }

    // A bot token is three base64 pieces separated by dots. Accepts it with "Bot " or quotes around it.
    private static string CleanToken(string raw)
    {
        if (raw == null) return null;
        string t = raw.Trim().Trim('"', '\'').Trim();
        if (t.StartsWith("Bot ", StringComparison.OrdinalIgnoreCase)) t = t.Substring(4).Trim();
        if (t.Length < 50 || t.Length > 200) return null;
        var parts = t.Split('.');
        if (parts.Length != 3) return null;
        foreach (char ch in t) if (!(char.IsLetterOrDigit(ch) || ch == '.' || ch == '_' || ch == '-')) return null;
        return t;
    }

    private static string AvatarUrl(JObject user)
    {
        if (user == null) return null;
        string id = (string)user["id"], hash = (string)user["avatar"];
        if (!string.IsNullOrEmpty(hash)) return "https://cdn.discordapp.com/avatars/" + id + "/" + hash + ".png?size=64";
        ulong n;
        int idx = ulong.TryParse(id, out n) ? (int)((n >> 22) % 6) : 0;
        return "https://cdn.discordapp.com/embed/avatars/" + idx + ".png";
    }

    private static string GuildIcon(GuildCache g)
    {
        return string.IsNullOrEmpty(g.Icon) ? null : "https://cdn.discordapp.com/icons/" + g.Id + "/" + g.Icon + ".png?size=64";
    }

    private static string Friendly(Exception ex)
    {
        if (ex is DiscordApiException) return ex.Message;
        if (ex is HttpRequestException || ex is TaskCanceledException) return "Couldn't reach Discord. Is the internet connection up?";
        return "The Discord engine hit an error: " + ex.Message;
    }

    private static string Get(Dictionary<string, string> a, string key)
    {
        string v;
        return a.TryGetValue(key, out v) ? v : null;
    }

    private string Arg(string name)
    {
        object v;
        return args.TryGetValue(name, out v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture) : null;
    }
}
