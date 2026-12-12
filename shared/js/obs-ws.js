// Tiny obs-websocket v5 client shared by Stream Tools pages.
// Relays custom events between pages (BroadcastCustomEvent) and sends requests.
(function () {
  "use strict";
  const ST = (window.StreamTools = window.StreamTools || {});

  async function sha256Base64(str) {
    const bytes = new TextEncoder().encode(str);
    let digest = null;
    if (window.crypto && crypto.subtle) {
      try {
        digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      } catch (_) {
        /* fall back below */
      }
    }
    if (!digest) digest = ST.sha256(bytes);
    let bin = "";
    for (const b of digest) bin += String.fromCharCode(b);
    return btoa(bin);
  }
  ST.sha256Base64 = sha256Base64;

  // OBS and Streamer.bot use the same challenge/salt scheme.
  ST.authResponse = async function (password, salt, challenge) {
    const secret = await sha256Base64(password + salt);
    return sha256Base64(secret + challenge);
  };

  const EVENT_SUB_GENERAL = 1 << 0; // CustomEvent lives in the General category

  class ObsBridge {
    // opts: host, port, password, eventSource (filters/labels custom events), onStatus, onEvent
    constructor(opts) {
      this.opts = opts || {};
      this.ws = null;
      this.ready = false;
      this.reqId = 0;
      this.retryTimer = null;
      this.pending = new Map(); // requestId -> { resolve, reject }
    }

    connect() {
      this._open();
    }

    _status(state, detail) {
      if (this.opts.onStatus) this.opts.onStatus(state, detail || "");
    }

    _retry(ms) {
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this._open(), ms);
    }

    _open() {
      const host = this.opts.host || "127.0.0.1";
      const port = this.opts.port || 4455;
      this._status("connecting", `ws://${host}:${port}`);
      let ws;
      try {
        ws = new WebSocket(`ws://${host}:${port}`);
      } catch (_) {
        this._retry(5000);
        return;
      }
      this.ws = ws;
      let gaveUp = false;

      ws.onmessage = async (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch (_) {
          return;
        }
        if (msg.op === 0) {
          // Hello -> Identify
          const identify = { rpcVersion: 1, eventSubscriptions: EVENT_SUB_GENERAL };
          const auth = msg.d && msg.d.authentication;
          if (auth) {
            if (!this.opts.password) {
              gaveUp = true;
              this._status("error", "OBS WebSocket requires a password. Run Stream Tools setup again to fix it.");
              ws.close();
              return;
            }
            identify.authentication = await ST.authResponse(this.opts.password, auth.salt, auth.challenge);
          }
          ws.send(JSON.stringify({ op: 1, d: identify }));
        } else if (msg.op === 2) {
          this.ready = true;
          this._status("connected", `ws://${host}:${port}`);
        } else if (msg.op === 7 && msg.d) {
          const p = this.pending.get(msg.d.requestId);
          if (!p) return;
          this.pending.delete(msg.d.requestId);
          const st = msg.d.requestStatus || {};
          if (st.result) p.resolve(msg.d.responseData || {});
          else p.reject(new Error(st.comment || `OBS request failed (code ${st.code})`));
        } else if (msg.op === 5 && msg.d && msg.d.eventType === "CustomEvent") {
          const data = msg.d.eventData || {};
          if (this.opts.onEvent && (!this.opts.eventSource || data.source === this.opts.eventSource)) this.opts.onEvent(data);
        }
      };

      ws.onclose = (ev) => {
        this.ready = false;
        for (const p of this.pending.values()) p.reject(new Error("Disconnected from OBS"));
        this.pending.clear();
        if (ev.code === 4009) {
          this._status("error", "Wrong OBS WebSocket password. Run Stream Tools setup again to fix it.");
          this._retry(15000);
        } else if (gaveUp) {
          this._retry(15000);
        } else {
          this._status("disconnected", "Can't reach OBS. Is the WebSocket server enabled?");
          this._retry(3000);
        }
      };
    }

    request(requestType, requestData) {
      if (!this.ready || !this.ws) return Promise.reject(new Error("Not connected to OBS"));
      const requestId = "st-" + ++this.reqId;
      return new Promise((resolve, reject) => {
        this.pending.set(requestId, { resolve, reject });
        this.ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData: requestData || {} } }));
        setTimeout(() => {
          if (this.pending.delete(requestId)) reject(new Error("OBS didn't respond"));
        }, 8000);
      });
    }

    // Sends an event to every connected client. Returns false if not connected.
    broadcast(data) {
      if (!this.ready) return false;
      this.request("BroadcastCustomEvent", {
        eventData: Object.assign({ source: this.opts.eventSource }, data),
      }).catch((e) => console.warn("[stream-tools] broadcast failed:", e.message));
      return true;
    }
  }

  ST.ObsBridge = ObsBridge;

  // ---- Shared OBS helpers --------------------------------------------------

  // Path on disk of a sibling page of the current one (e.g. "overlay.html").
  ST.siblingPath = function (fileName) {
    return decodeURIComponent(location.pathname)
      .replace(/^\/+/, "")
      .replace(/[^/]*$/, fileName);
  };

  const norm = (s) => (s || "").replace(/\\/g, "/").toLowerCase();

  // True if any browser source in OBS points at `filePath`.
  ST.obsHasBrowserSource = async function (obs, filePath) {
    const { inputs } = await obs.request("GetInputList");
    for (const input of inputs) {
      if (!String(input.inputKind).startsWith("browser_source")) continue;
      const { inputSettings: s } = await obs.request("GetInputSettings", { inputName: input.inputName });
      const target = s.is_local_file ? s.local_file : s.url;
      if (norm(target).includes(norm(filePath))) return true;
    }
    return false;
  };

  // Adds a local-file browser source to the current program scene. Returns the scene name.
  ST.obsAddBrowserSource = async function (obs, baseName, filePath, size) {
    const scene = await obs.request("GetCurrentProgramScene");
    const sceneName = scene.currentProgramSceneName || scene.sceneName;
    const video = await obs.request("GetVideoSettings");
    const { inputs } = await obs.request("GetInputList");
    const taken = new Set(inputs.map((i) => i.inputName));
    let inputName = baseName;
    for (let n = 2; taken.has(inputName); n++) inputName = `${baseName} ${n}`;
    await obs.request("CreateInput", {
      sceneName,
      inputName,
      inputKind: "browser_source",
      inputSettings: {
        is_local_file: true,
        local_file: filePath,
        width: (size && size.width) || video.baseWidth,
        height: (size && size.height) || video.baseHeight,
        shutdown: false,
        restart_when_active: false,
      },
      sceneItemEnabled: true,
    });
    return sceneName;
  };
})();
