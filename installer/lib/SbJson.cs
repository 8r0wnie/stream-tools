// JSON editing for Streamer.bot's data files, compiled by setup.ps1 with Add-Type
// against Streamer.bot's own Newtonsoft.Json. C# 5 syntax only (Windows PowerShell's compiler).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

public static class StreamToolsSbJson
{
    public const string ActionId = "b41dc0de-ba1d-4c01-8000-5e7a3e1d0001";
    public const string QueueId = "b41dc0de-ba1d-4c01-8000-5e7a3e1d0002";
    public const string SubActionId = "b41dc0de-ba1d-4c01-8000-5e7a3e1d0003";
    public const string ActionName = "Stream Rewards Engine";
    public const string GroupName = "Stream Rewards";
    public const string QueueName = "Stream Rewards";

    // The Discord engine: no triggers (the dock and overlays call it). Its queue is blocking so two calls
    // arriving while Streamer.bot first compiles it can't create two copies; Execute returns at once anyway.
    public const string DiscordActionId = "b41dc0de-ba1d-4c01-8000-5e7a3e1d0011";
    public const string DiscordQueueId = "b41dc0de-ba1d-4c01-8000-5e7a3e1d0012";
    public const string DiscordSubActionId = "b41dc0de-ba1d-4c01-8000-5e7a3e1d0013";
    public const string DiscordActionName = "Stream Tools Discord";
    public const string DiscordGroupName = "Stream Tools";
    public const string DiscordQueueName = "Stream Tools Discord";

    static JObject Read(string path)
    {
        var set = new JsonSerializerSettings();
        set.DateParseHandling = DateParseHandling.None;
        set.FloatParseHandling = FloatParseHandling.Decimal;
        return JsonConvert.DeserializeObject<JObject>(File.ReadAllText(path), set);
    }

    // Keeps the file's BOM (or lack of it) and writes via a temp file.
    static void Write(string path, JObject obj)
    {
        byte[] head = new byte[3];
        bool bom = false;
        using (var fs = File.OpenRead(path)) { bom = fs.Read(head, 0, 3) == 3 && head[0] == 0xEF && head[1] == 0xBB && head[2] == 0xBF; }
        string tmp = path + ".streamtools.tmp";
        File.WriteAllText(tmp, obj.ToString(Formatting.None), new UTF8Encoding(bom));
        File.Copy(tmp, path, true);
        File.Delete(tmp);
    }

    public static string RoundTrip(string path)
    {
        return Read(path).ToString(Formatting.None);
    }

    public static string StableGuid(string seed)
    {
        using (var md5 = MD5.Create())
        {
            byte[] h = md5.ComputeHash(Encoding.UTF8.GetBytes("stream-tools:" + seed));
            h[7] = (byte)((h[7] & 0x0F) | 0x30);
            h[8] = (byte)((h[8] & 0x3F) | 0x80);
            return new Guid(h).ToString();
        }
    }

    static JObject Trigger(int type, string seed, JObject extra)
    {
        var t = extra ?? new JObject();
        t["id"] = StableGuid("trigger:" + type + ":" + seed);
        t["type"] = type;
        t["enabled"] = true;
        t["exclusions"] = new JArray();
        return t;
    }

    // ---------------------------------------------------------------- actions

    // Adds or replaces the engine action. A switched-off action stays off unless forceEnable. Returns "added|updated;rewards=N".
    public static string InstallAction(string actionsPath, string rewardsPath, string engineCode, string[] references, bool forceEnable)
    {
        var triggers = new JArray();
        triggers.Add(Trigger(133, "chat", null));
        triggers.Add(Trigger(102, "cheer", new JObject(new JProperty("min", -1), new JProperty("max", -1))));
        triggers.Add(Trigger(103, "sub", new JObject(new JProperty("tiers", 16))));
        triggers.Add(Trigger(104, "resub", new JObject(new JProperty("tiers", 16), new JProperty("min", -1), new JProperty("max", -1))));
        triggers.Add(Trigger(105, "giftsub", new JObject(new JProperty("tiers", 16), new JProperty("min", -1), new JProperty("max", -1),
            new JProperty("subType", 0), new JProperty("monthsGifted", 15))));
        triggers.Add(Trigger(106, "giftbomb", new JObject(new JProperty("tiers", 16), new JProperty("min", -1), new JProperty("max", -1))));
        triggers.Add(Trigger(124, "present", null));
        triggers.Add(Trigger(154, "online", null));
        triggers.Add(Trigger(155, "offline", null));

        // Channel point redemptions: Streamer.bot triggers are per reward.
        int rewards = 0;
        if (!string.IsNullOrEmpty(rewardsPath) && File.Exists(rewardsPath))
        {
            JArray list = Read(rewardsPath)["rewards"] as JArray;
            if (list != null)
            {
                foreach (JToken r in list)
                {
                    string rid = (string)r["id"];
                    if (string.IsNullOrEmpty(rid)) continue;
                    triggers.Add(Trigger(112, "reward:" + rid, new JObject(new JProperty("rewardId", rid))));
                    rewards++;
                }
            }
        }

        return InstallEngine(actionsPath, ActionId, QueueId, SubActionId, ActionName, GroupName, QueueName, true, triggers, engineCode, references, forceEnable)
            + ";rewards=" + rewards;
    }

    // Adds or replaces the Discord engine action. Returns "added" or "updated".
    public static string InstallDiscordAction(string actionsPath, string engineCode, string[] references, bool forceEnable)
    {
        return InstallEngine(actionsPath, DiscordActionId, DiscordQueueId, DiscordSubActionId, DiscordActionName, DiscordGroupName,
            DiscordQueueName, true, new JArray(), engineCode, references, forceEnable);
    }

    // One C# action with its own queue and group. A switched-off action stays off unless forceEnable.
    static string InstallEngine(string actionsPath, string actionId, string queueId, string subActionId, string actionName,
        string groupName, string queueName, bool blocking, JArray triggers, string engineCode, string[] references, bool forceEnable)
    {
        JObject doc = Read(actionsPath);

        JArray queues = doc["queues"] as JArray;
        if (queues == null) { queues = new JArray(); doc["queues"] = queues; }
        JToken queue = queues.FirstOrDefault(q => (string)q["id"] == queueId);
        if (queue == null)
            queues.Add(new JObject(new JProperty("id", queueId), new JProperty("blocking", blocking), new JProperty("name", queueName)));
        else if (queue["blocking"] == null || queue["blocking"].Type != JTokenType.Boolean || (bool)queue["blocking"] != blocking)
            queue["blocking"] = blocking;

        JArray groups = doc["groups"] as JArray;
        if (groups == null) { groups = new JArray(); doc["groups"] = groups; }
        if (!groups.Any(g => (string)g == groupName)) groups.Add(groupName);

        JArray actions = doc["actions"] as JArray;
        if (actions == null) { actions = new JArray(); doc["actions"] = actions; }
        JToken existing = actions.FirstOrDefault(a => (string)a["id"] == actionId);
        bool enabled = true;
        if (existing != null)
        {
            enabled = forceEnable || existing["enabled"] == null || (bool)existing["enabled"];
            existing.Remove();
        }

        var sub = new JObject();
        sub["name"] = actionName;
        sub["description"] = "Installed by Stream Tools setup. Edit the source in the Stream Tools repo, not here.";
        sub["references"] = new JArray(references);
        sub["byteCode"] = Convert.ToBase64String(Encoding.UTF8.GetBytes(engineCode));
        sub["precompile"] = true;
        sub["delayStart"] = false;
        sub["saveResultToVariable"] = false;
        sub["saveToVariable"] = "";
        sub["id"] = subActionId;
        sub["weight"] = 0.0m;
        sub["type"] = 99999;
        sub["parentId"] = null;
        sub["enabled"] = true;
        sub["index"] = 0;

        var action = new JObject();
        action["id"] = actionId;
        action["queue"] = queueId;
        action["enabled"] = enabled;
        action["excludeFromHistory"] = true;
        action["excludeFromPending"] = true;
        action["name"] = actionName;
        action["group"] = groupName;
        action["alwaysRun"] = false;
        action["randomAction"] = false;
        action["concurrent"] = false;
        action["triggers"] = triggers;
        action["subActions"] = new JArray(sub);
        action["collapsedGroups"] = new JArray();
        actions.Add(action);

        Write(actionsPath, doc);
        return existing != null ? "updated" : "added";
    }

    public static bool UninstallAction(string actionsPath)
    {
        return UninstallEngine(actionsPath, ActionId, QueueId, GroupName);
    }

    public static bool UninstallDiscordAction(string actionsPath)
    {
        return UninstallEngine(actionsPath, DiscordActionId, DiscordQueueId, DiscordGroupName);
    }

    static bool UninstallEngine(string actionsPath, string actionId, string queueId, string groupName)
    {
        JObject doc = Read(actionsPath);
        bool changed = false;
        JArray actions = doc["actions"] as JArray;
        if (actions != null)
            foreach (JToken a in actions.Where(x => (string)x["id"] == actionId).ToList()) { a.Remove(); changed = true; }
        JArray queues = doc["queues"] as JArray;
        if (queues != null)
            foreach (JToken q in queues.Where(x => (string)x["id"] == queueId).ToList()) { q.Remove(); changed = true; }
        JArray groups = doc["groups"] as JArray;
        bool groupUsed = actions != null && actions.Any(x => (string)x["group"] == groupName);
        if (groups != null && !groupUsed)
            foreach (JToken g in groups.Where(x => (string)x == groupName).ToList()) { g.Remove(); changed = true; }
        if (changed) Write(actionsPath, doc);
        return changed;
    }

    // Switches on the Streamer.bot commands that the BaldCoin shop had switched off. Returns how many.
    public static int RestoreCommands(string commandsPath, string takenPath)
    {
        if (!File.Exists(commandsPath) || !File.Exists(takenPath)) return 0;
        JArray taken = JsonConvert.DeserializeObject<JArray>(File.ReadAllText(takenPath)) ?? new JArray();
        var ids = new HashSet<string>(taken.Select(x => (string)x["Id"]).Where(x => x != null), StringComparer.OrdinalIgnoreCase);
        int n = 0;
        if (ids.Count > 0)
        {
            JObject doc = Read(commandsPath);
            JArray commands = doc["commands"] as JArray ?? new JArray();
            foreach (JToken c in commands.Where(x => ids.Contains((string)x["id"] ?? ""))) { c["enabled"] = true; n++; }
            if (n > 0) Write(commandsPath, doc);
        }
        File.WriteAllText(takenPath, "[]");
        return n;
    }

    // --------------------------------------------------------------- settings

    // Returns address, port, autoStart, enableAuth, authPassword, presentViewersEnabled.
    public static Dictionary<string, string> ReadSettings(string settingsPath)
    {
        JObject st = Read(settingsPath);
        var d = new Dictionary<string, string>();
        JObject ws = st["websockets"] as JObject ?? new JObject();
        d["address"] = (string)ws["address"] ?? "";
        d["port"] = ws["port"] != null ? ws["port"].ToString() : "0";
        d["autoStart"] = ws["autoStart"] != null && ws["autoStart"].Type == JTokenType.Boolean && (bool)ws["autoStart"] ? "true" : "false";
        d["enableAuth"] = ws["enableAuth"] != null && ws["enableAuth"].Type == JTokenType.Boolean && (bool)ws["enableAuth"] ? "true" : "false";
        d["authPassword"] = (string)ws["authPassword"] ?? "";
        JObject tw = st["twitch"] as JObject;
        d["presentViewersEnabled"] = tw != null && tw["presentViewersEnabled"] != null && (bool)tw["presentViewersEnabled"] ? "true" : "false";
        return d;
    }

    public static void ApplySettings(string settingsPath, string address, int port, bool enablePresentViewers)
    {
        JObject st = Read(settingsPath);
        JObject ws = st["websockets"] as JObject;
        if (ws == null) { ws = new JObject(); st["websockets"] = ws; }
        ws["address"] = address;
        ws["port"] = port;
        ws["autoStart"] = true;
        if (enablePresentViewers)
        {
            JObject tw = st["twitch"] as JObject;
            if (tw != null) tw["presentViewersEnabled"] = true;
        }
        Write(settingsPath, st);
    }
}
