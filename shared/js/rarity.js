// Loot-rarity colors for BaldCoin levels, shared by every overlay and dock.
// Five equal bands below the top level, and Mythic (rainbow) at the top level.
// Same table as RarityNames / RarityColors in RewardsEngine.cs.
(function () {
  "use strict";
  const ST = (window.StreamTools = window.StreamTools || {});

  const BANDS = [
    { name: "Common", color: "#ECEFF1", text: "#1b1b1b" },
    { name: "Uncommon", color: "#43A047", text: "#ffffff" },
    { name: "Rare", color: "#1E88E5", text: "#ffffff" },
    { name: "Epic", color: "#8E24AA", text: "#ffffff" },
    { name: "Legendary", color: "#FB8C00", text: "#1b1b1b" },
    { name: "Mythic", color: "#E040FB", text: "#1b1b1b" },
  ];

  // rarity(level) -> { index 0-5, name, color, text, mythic }
  ST.rarity = function (level, maxLevel) {
    const max = Math.max(5, maxLevel || 100);
    const l = Math.max(1, Math.floor(level || 1));
    const index = l >= max ? 5 : Math.max(0, Math.min(4, Math.floor((l * 5) / max)));
    return Object.assign({ index, mythic: index === 5 }, BANDS[index]);
  };

  // Colors an element (pill, bar...) for a level. Mythic gets a moving rainbow.
  ST.paintRarity = function (el, level, maxLevel) {
    const r = ST.rarity(level, maxLevel);
    el.style.background = r.mythic ? "" : r.color;
    el.style.color = r.text;
    el.classList.toggle("st-mythic", r.mythic);
    return r;
  };

  const CSS = `
.st-mythic {
  background: linear-gradient(100deg, #ff5f6d, #ffc371, #f9f871, #5ef2a0, #4fc3f7, #b388ff, #ff80ab, #ff5f6d) 0 0 / 300% 100% !important;
  animation: st-mythic 4s linear infinite;
  color: #1b1b1b !important;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.55);
}
@keyframes st-mythic { to { background-position: 300% 0; } }`;
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);
})();
