// Donations, relayed by Streamer.bot from whichever tip services are connected there.
// connect(config, { onStatus, onMessage }) emits the same normalized messages as chat.
(function () {
  "use strict";
  const CH = (window.ChatHighlight = window.ChatHighlight || {});
  const ST = window.StreamTools;

  // Streamer.bot event source -> events we show.
  const EVENTS = {
    StreamElements: ["Tip"],
    Streamlabs: ["Donation", "CharityDonation"],
    Kofi: ["Donation", "Subscription", "Resubscription"],
    TipeeeStream: ["Donation"],
    Fourthwall: ["Donation"],
    DonorDrive: ["Donation"],
    Pallygg: ["CampaignTip"],
  };
  const SERVICE_NAMES = { Kofi: "Ko-fi", Pallygg: "Pally.gg" };

  // Services name and nest their fields differently, so look each one up by every
  // known name, outermost first. Keys are compared without case.
  const FIELDS = {
    name: ["donationfrom", "charitydonationfrom", "tipusername", "fromname", "from", "displayname", "username", "name"],
    formatted: ["donationformattedamount", "charitydonationformattedamount", "formattedamount"],
    amount: ["donationamount", "charitydonationamount", "tipamount", "amount", "total", "value"],
    currency: ["donationcurrency", "charitydonationcurrency", "tipcurrency", "currency", "currencycode"],
    message: ["donationmessage", "charitydonationmessage", "tipmessage", "message", "comment", "note"],
    avatar: ["tipavatar", "avatar", "avatarurl"],
    isPublic: ["ispublic"],
  };

  function find(data, names) {
    let layer = [data];
    for (let depth = 0; depth < 4 && layer.length; depth++) {
      for (const name of names) {
        for (const obj of layer) {
          for (const [k, v] of Object.entries(obj)) {
            if (k.toLowerCase() === name && v !== null && v !== "" && typeof v !== "object") return v;
          }
        }
      }
      layer = layer.flatMap((o) => Object.values(o)).filter((v) => v && typeof v === "object");
    }
    return null;
  }

  function toMessage(source, type, data) {
    const rawAmount = find(data, FIELDS.amount);
    const number = rawAmount === null ? NaN : Number(String(rawAmount).replace(/[^0-9.-]/g, ""));
    const known = Number.isFinite(number) && number > 0;
    const currency = find(data, FIELDS.currency);
    const amount =
      known && currency ? CH.formatMoney(number, currency) : String(find(data, FIELDS.formatted) || (known ? number : ""));
    const name = String(find(data, FIELDS.name) || "Anonymous").trim();
    // Ko-fi lets supporters keep their message private: never put those on screen.
    const isPublic = String(find(data, FIELDS.isPublic) ?? "true").toLowerCase() !== "false";
    const text = isPublic ? String(find(data, FIELDS.message) || "").trim() : "";
    const avatar = String(find(data, FIELDS.avatar) || "");
    const monthly = /subscription/i.test(type);
    return {
      id: `tip-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      platform: "donation",
      userId: "",
      username: name,
      displayName: name,
      color: "",
      roles: [],
      parts: text ? [{ type: "text", text }] : [],
      text,
      isAction: false,
      timestamp: Date.now(),
      avatar: /^https:\/\//i.test(avatar) ? avatar : null,
      note: isPublic ? "" : "(private message, not shown)",
      // Shown as a tooltip in the dock if we couldn't read the amount, so it can be reported.
      raw: amount ? "" : JSON.stringify({ source, type, data: isPublic ? data : "private" }),
      event: {
        kind: "donation",
        amount: amount || "Tip",
        label: `${monthly ? "Monthly support" : "Donated"} · ${SERVICE_NAMES[source] || source}`,
        headline: !amount ? "Sent a donation!" : monthly ? `Supports monthly with ${amount}!` : `Donated ${amount}!`,
        level: number >= 50 ? 3 : number >= 10 ? 2 : 1,
      },
    };
  }

  CH.donations = {
    connect(config, handlers) {
      const client = new ST.StreamerbotClient({
        host: config.host,
        port: config.port,
        password: config.password,
        actionId: config.actionId || "b41dc0de-ba1d-4c01-8000-5e7a3e1d0001", // BaldCoin, for ranks
        events: EVENTS,
        onStatus: handlers.onStatus,
        onRawEvent(source, type, data) {
          if (EVENTS[source] && EVENTS[source].includes(type)) handlers.onMessage(toMessage(source, type, data || {}));
        },
      });
      client.connect();
      return client;
    },
    _internals: { toMessage, EVENTS },
  };
})();
