// Minimal Streamer.bot WebSocket client shared by Stream Tools pages.
// Talks to engines (C# actions) that answer DoAction calls by broadcasting
// { source, type, requestId, data } with CPH.WebsocketBroadcastJson.
(function () {
  "use strict";
  const ST = (window.StreamTools = window.StreamTools || {});

  class StreamerbotClient {
    // opts: host, port, password, actionId, eventSource, engineName, onStatus(state, detail), onEvent(msg)
    //   events: { Source: ["Type", ...] } other Streamer.bot events to receive, via onRawEvent(source, type, data)
    constructor(opts) {
      this.opts = opts || {};
      this.ws = null;
      this.ready = false;
      this.n = 0;
      this.pending = new Map(); // request id -> resolve
      this.waiters = new Map(); // engine requestId -> { type, resolve, reject }
      this.retryTimer = null;
    }

    connect() {
      this._open();
    }

    _status(state, detail) {
      if (this.opts.onStatus) this.opts.onStatus(state, detail || "");
    }

    _open() {
      const host = this.opts.host || "127.0.0.1";
      const port = this.opts.port || 8080;
      this._status("connecting", `ws://${host}:${port}`);
      let ws;
      try {
        ws = new WebSocket(`ws://${host}:${port}/`);
      } catch (_) {
        this._retryLater(5000);
        return;
      }
      this.ws = ws;

      ws.onmessage = async (ev) => {
        let m;
        try {
          m = JSON.parse(ev.data);
        } catch (_) {
          return;
        }
        if (m.request === "Hello") {
          try {
            if (m.authentication) {
              if (!this.opts.password) {
                this._status("error", "Streamer.bot WebSocket needs a password. Run Stream Tools setup again.");
                return;
              }
              const auth = await ST.authResponse(this.opts.password, m.authentication.salt, m.authentication.challenge);
              const r = await this._send("Authenticate", { authentication: auth });
              if (r.status !== "ok") {
                this._status("error", "Streamer.bot rejected the WebSocket password. Run Stream Tools setup again.");
                return;
              }
            }
            const events = Object.assign({ General: ["Custom"] }, await this._supportedEvents());
            const sub = await this._send("Subscribe", { events });
            if (sub.status !== "ok") throw new Error(sub.error || "Streamer.bot refused the event subscription");
            this.ready = true;
            this._status("connected", `ws://${host}:${port}`);
          } catch (e) {
            this._status("error", e.message);
          }
          return;
        }
        if (m.id && this.pending.has(m.id)) {
          this.pending.get(m.id)(m);
          this.pending.delete(m.id);
          return;
        }
        if (m.event && m.event.source === "General" && m.event.type === "Custom" && m.data) {
          const d = m.data;
          if (this.opts.eventSource && d.source !== this.opts.eventSource) return;
          if (d.requestId && this.waiters.has(d.requestId)) {
            const w = this.waiters.get(d.requestId);
            if (d.type === w.type || d.type === "error") {
              this.waiters.delete(d.requestId);
              if (d.type === "error") w.reject(new Error(String(d.data)));
              else w.resolve(d.data);
            }
          }
          if (this.opts.onEvent) this.opts.onEvent(d);
        } else if (m.event && this.opts.onRawEvent) {
          this.opts.onRawEvent(m.event.source, m.event.type, m.data);
        }
      };

      ws.onclose = () => {
        const was = this.ready;
        this.ready = false;
        for (const r of this.pending.values()) r({ status: "error", error: "disconnected" });
        this.pending.clear();
        for (const w of this.waiters.values()) w.reject(new Error("Disconnected from Streamer.bot"));
        this.waiters.clear();
        this._status("disconnected", was ? "Lost connection to Streamer.bot. Reconnecting…" : "Can't reach Streamer.bot. Is it running?");
        this._retryLater(3000);
      };
    }

    // opts.events, limited to what this Streamer.bot version knows about.
    async _supportedEvents() {
      const wanted = this.opts.events;
      if (!wanted) return {};
      const known = (await this._send("GetEvents")).events || {};
      const out = {};
      for (const [source, types] of Object.entries(wanted)) {
        const have = types.filter((t) => (known[source] || []).includes(t));
        if (have.length) out[source] = have;
      }
      return out;
    }

    _retryLater(ms) {
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this._open(), ms);
    }

    _send(request, body) {
      const id = "st" + ++this.n;
      return new Promise((resolve, reject) => {
        this.pending.set(id, resolve);
        this.ws.send(JSON.stringify(Object.assign({ request, id }, body || {})));
        setTimeout(() => {
          if (this.pending.delete(id)) reject(new Error("Streamer.bot didn't respond"));
        }, 8000);
      });
    }

    // Run the engine action with args. Fire-and-forget.
    async doAction(args) {
      if (!this.ready) throw new Error("Not connected to Streamer.bot");
      const r = await this._send("DoAction", { action: { id: this.opts.actionId }, args: args || {} });
      if (r.status !== "ok") throw new Error(r.error || "Streamer.bot couldn't run the action. Is it enabled?");
    }

    // Call an engine API command and wait for its broadcast reply of type `replyType`.
    // The first call after Streamer.bot starts can be slow: it compiles the engine first.
    call(command, args, replyType, timeoutMs) {
      const requestId = "q" + Date.now().toString(36) + ++this.n;
      return new Promise((resolve, reject) => {
        this.waiters.set(requestId, { type: replyType, resolve, reject });
        setTimeout(() => {
          if (this.waiters.delete(requestId)) reject(new Error(`The ${this.opts.engineName || "rewards engine"} didn't answer in time.`));
        }, timeoutMs || 8000);
        const a = Object.assign({ rsCommand: command, rsRequestId: requestId }, args || {});
        this.doAction(a).catch((e) => {
          if (this.waiters.delete(requestId)) reject(e);
        });
      });
    }

    // What Streamer.bot says about the engine action: { id, name, enabled, ... } or null if it isn't there.
    async actionInfo() {
      const r = await this._send("GetActions");
      if (r.status !== "ok" || !Array.isArray(r.actions)) throw new Error(r.error || "Streamer.bot didn't list its actions");
      return r.actions.find((a) => a.id === this.opts.actionId) || null;
    }
  }

  ST.StreamerbotClient = StreamerbotClient;
})();
