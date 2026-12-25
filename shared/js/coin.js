// The BaldCoin picture, for tools other than BaldCoin itself (Chat Highlight shows a viewer's balance).
// Same drawing as SR.coinSvg in stream-rewards/src/js/common.js.
(function () {
  "use strict";
  const ST = (window.StreamTools = window.StreamTools || {});
  ST.coinSvg =
    '<svg viewBox="0 0 64 64" aria-hidden="true">' +
    '<defs><radialGradient id="st-coin" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#FFF3B0"/><stop offset=".45" stop-color="#FFC83D"/><stop offset="1" stop-color="#C98A00"/></radialGradient></defs>' +
    '<circle cx="32" cy="32" r="30" fill="url(#st-coin)" stroke="#9A6A00" stroke-width="3"/>' +
    '<circle cx="32" cy="32" r="23" fill="none" stroke="#B57E00" stroke-width="2" stroke-dasharray="3 3"/>' +
    '<path d="M25 18v28M30 15v6M30 43v6" stroke="#7A5200" stroke-width="3.5" stroke-linecap="round"/>' +
    '<path d="M23 20h12.5a6.5 6.5 0 0 1 0 13H23M23 33h14a6.5 6.5 0 0 1 0 13H23" fill="none" stroke="#7A5200" stroke-width="4" stroke-linejoin="round"/>' +
    '<ellipse cx="24" cy="17" rx="7" ry="3.5" fill="#fff" opacity=".55" transform="rotate(-25 24 17)"/>' +
    "</svg>";
})();
