// Hyper.EX.69 bunny logo (the user's design, 9 Dec 2026) as SVG builders, for the control panel.
//   badge     three grey rings with the white bunny
//   wordmark  "HYPER.EX.69" in the brush lettering
//   logo      badge + wordmark side by side (headers)
//   stacked   badge over the wordmark (as the artwork)
// `set` picks the bunny: "bunny" (button eyes, the live one) or "torn" (torn ear, moon and X eyes).
// `ink` is the lettering colour: white on dark backgrounds, near-black on light ones.
const P = require("./paths.json");

const RINGS = ["#333333", "#464646", "#505050"];
const INK_DARK_BG = "#ffffff";
const INK_LIGHT_BG = "#111111";
const SETS = { bunny: P.buttonEyes, torn: P.tornEar };

const badgeG = (set = "bunny") =>
  `<circle r="100" fill="${RINGS[0]}"/><circle r="87.88" fill="${RINGS[1]}"/><circle r="72.12" fill="${RINGS[2]}"/><path fill="#ffffff" fill-rule="evenodd" d="${SETS[set]}"/>`;
const wordG = (ink) => `<path fill="${ink}" fill-rule="evenodd" d="${P.word}"/>`;
const svg = (vb, w, h, body, bg) => {
  const [x, y, vw, vh] = vb.split(" ");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${w}" height="${h}">${bg ? `<rect x="${x}" y="${y}" width="${vw}" height="${vh}" fill="${bg}"/>` : ""}${body}</svg>\n`;
};

// side by side: letters 46% of the badge's height, a 30-unit gap
const WS = 92 / P.wordH;
const LOGO_W = 200 + 30 + P.wordW * WS;
// stacked: the lettering a little wider than the badge, as in the artwork
const SS = 228 / P.wordW;
const ST_W = 228;
const ST_H = 200 + 10 + P.wordH * SS;

const logoBody = (ink, set) =>
  `<g transform="translate(100 100)">${badgeG(set)}</g><g transform="translate(230 ${((200 - P.wordH * WS) / 2).toFixed(2)}) scale(${WS.toFixed(5)})">${wordG(ink)}</g>`;
const stackedBody = (ink, set) =>
  `<g transform="translate(114 100)">${badgeG(set)}</g><g transform="translate(0 210) scale(${SS.toFixed(5)})">${wordG(ink)}</g>`;

module.exports = {
  RINGS, INK_DARK_BG, INK_LIGHT_BG, SETS: Object.keys(SETS),
  LOGO_RATIO: LOGO_W / 200,
  STACKED_RATIO: ST_W / ST_H,
  badge: (px = 512, set = "bunny", bg) => svg("-100 -100 200 200", px, px, badgeG(set), bg),
  /** The badge inside a square with a margin (app icons): `pad` in badge units around the rings. */
  icon: (px = 512, set = "bunny", bg = "#12171b", pad = 18) => svg(`${-100 - pad} ${-100 - pad} ${200 + 2 * pad} ${200 + 2 * pad}`, px, px, badgeG(set), bg),
  wordmark: (ink = INK_DARK_BG, h = 103) => svg(`0 0 ${P.wordW} ${P.wordH}`, Math.round((h * P.wordW) / P.wordH), h, wordG(ink)),
  logo: (ink = INK_DARK_BG, h = 200, set = "bunny") => svg(`0 0 ${LOGO_W.toFixed(2)} 200`, Math.round((h * LOGO_W) / 200), h, logoBody(ink, set)),
  stacked: (ink = INK_DARK_BG, h = 250, set = "bunny") => svg(`0 0 ${ST_W} ${ST_H.toFixed(2)}`, Math.round((h * ST_W) / ST_H), h, stackedBody(ink, set)),
  /** A W x H banner on `bg` with the artwork centred: "stacked" (fills `fill` of the height) or "logo" (of the width). */
  banner: (W, H, { kind = "stacked", set = "bunny", ink = INK_DARK_BG, bg = "#0c0c0c", fill = 0.72 } = {}) => {
    if (kind === "logo") {
      const w = W * fill, s = w / LOGO_W, h = 200 * s;
      return svg(`0 0 ${W} ${H}`, W, H, `<g transform="translate(${((W - w) / 2).toFixed(2)} ${((H - h) / 2).toFixed(2)}) scale(${s.toFixed(5)})">${logoBody(ink, set)}</g>`, bg);
    }
    const h = H * fill, s = h / ST_H, w = ST_W * s;
    return svg(`0 0 ${W} ${H}`, W, H, `<g transform="translate(${((W - w) / 2).toFixed(2)} ${((H - h) / 2).toFixed(2)}) scale(${s.toFixed(5)})">${stackedBody(ink, set)}</g>`, bg);
  },
};
