// "Update available" banner for Stream Tools docks.
// The installer writes ../version.js (window.STREAM_TOOLS_INFO = { version, repo }).
// Checks the GitHub repo's latest release at most every 6 hours.
(function () {
  "use strict";
  const ST = (window.StreamTools = window.StreamTools || {});
  const CACHE_KEY = "stream-tools:latest-release";
  const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

  // "v1.10.2" > "1.9.0"
  ST.compareVersions = function (a, b) {
    const pa = String(a || "").replace(/^v/i, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
    const pb = String(b || "").replace(/^v/i, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  };

  async function latestRelease(repo) {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (cached && cached.repo === repo && Date.now() - cached.checkedAt < CHECK_EVERY_MS) return cached;
    } catch (_) {
      /* ignore */
    }
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!r.ok) throw new Error("GitHub " + r.status);
    const j = await r.json();
    const info = { repo, tag: j.tag_name, name: j.name || j.tag_name, url: j.html_url, checkedAt: Date.now() };
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(info));
    } catch (_) {
      /* ignore */
    }
    return info;
  }

  // Shows `el` with an update message if a newer release exists.
  ST.showUpdateBanner = async function (el) {
    const info = window.STREAM_TOOLS_INFO;
    if (!el || !info || !info.repo || !info.version) return;
    try {
      const latest = await latestRelease(info.repo);
      if (ST.compareVersions(latest.tag, info.version) <= 0) return;
      el.textContent = "";
      const strong = document.createElement("strong");
      strong.textContent = `Stream Tools ${latest.tag} is available`;
      el.appendChild(strong);
      el.appendChild(
        document.createTextNode(` (you have v${String(info.version).replace(/^v/i, "")}). Open "Stream Tools" from the Start menu and click Check for updates.`)
      );
      el.hidden = false;
    } catch (e) {
      console.info("[stream-tools] update check skipped:", e.message);
    }
  };
})();
