// Exports the Hyper.EX.69 bunny logo as HD files, and the control panel's own copies.
//   brand/assets/<set>/   for each bunny ("bunny" = button eyes, the live one; "torn" = torn ear):
//     SVG + transparent PNG: badge 2048², logo (badge + lettering) 1080 tall, logo-light (dark lettering),
//       stacked 2048 tall, stacked-light, wordmark 3000 wide (bunny folder only), wordmark-dark
//     PNG on black: banner-1920x1080, banner-3840x2160 (stacked), banner-wide-1920x1080 and
//       banner-wide-3840x2160 (side by side); icons on the panel's slate: icon-1024, icon-512, icon-192,
//       icon-180 (phone home screen), favicon-32 and favicon-16
//   web/public/brand/     what the control panel uses: favicon.svg, icon-32/180/192/512.png,
//     badge.svg, logo.svg, logo-light.svg, stacked.svg, wall.svg (live set)
// Run: node updated-superadmin/brand/make-assets.js   (LOGO=torn makes the torn-ear bunny the panel's)
const fs = require("fs");
const path = require("path");
const A = require("./art");
const { chromium } = require(path.join(__dirname, "..", "..", "hyperex69", "updated-app", "node_modules", "playwright-core"));

const OUT = path.join(__dirname, "assets");
const WEB = path.join(__dirname, "..", "web", "public", "brand");
const LIVE = process.env.LOGO === "torn" ? "torn" : "bunny";
const SLATE = "#12171b"; // the panel's page colour (stake.com's slate)
const N = "hyperex69";

const filesFor = (set) => {
  const f = {
    badge: { svg: A.badge(2048, set) },
    logo: { svg: A.logo(A.INK_DARK_BG, 1080, set) },
    "logo-light": { svg: A.logo(A.INK_LIGHT_BG, 1080, set) },
    stacked: { svg: A.stacked(A.INK_DARK_BG, 2048, set) },
    "stacked-light": { svg: A.stacked(A.INK_LIGHT_BG, 2048, set) },
    "banner-1920x1080": { svg: A.banner(1920, 1080, { set }), opaque: true },
    "banner-3840x2160": { svg: A.banner(3840, 2160, { set }), opaque: true },
    "banner-wide-1920x1080": { svg: A.banner(1920, 1080, { set, kind: "logo", fill: 0.78 }), opaque: true },
    "banner-wide-3840x2160": { svg: A.banner(3840, 2160, { set, kind: "logo", fill: 0.78 }), opaque: true },
    "icon-1024": { svg: A.icon(1024, set, SLATE), opaque: true, png: true },
    "icon-512": { svg: A.icon(512, set, SLATE), opaque: true, png: true },
    "icon-192": { svg: A.icon(192, set, SLATE), opaque: true, png: true },
    "icon-180": { svg: A.icon(180, set, SLATE), opaque: true, png: true },
    // tiny sizes: the badge alone, edge to edge, transparent
    "favicon-32": { svg: A.badge(32, set), png: true },
    "favicon-16": { svg: A.badge(16, set), png: true },
  };
  if (set === "bunny") {
    f.wordmark = { svg: A.wordmark(A.INK_DARK_BG, Math.round((3000 * 103) / 566)) };
    f["wordmark-dark"] = { svg: A.wordmark(A.INK_LIGHT_BG, Math.round((3000 * 103) / 566)) };
  }
  return f;
};

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 4000, height: 2200 }, deviceScaleFactor: 1 });
  const render = async (svg, file, opaque) => {
    await page.setContent(`<!doctype html><html><head><style>html,body{margin:0;background:transparent}</style></head><body><div id="art" style="display:inline-block;line-height:0">${svg}</div></body></html>`);
    await page.locator("#art").screenshot({ path: file, omitBackground: !opaque });
  };
  for (const set of A.SETS) {
    const dir = path.join(OUT, set);
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, { svg, opaque, png }] of Object.entries(filesFor(set))) {
      if (!png) fs.writeFileSync(path.join(dir, `${N}-${name}.svg`), svg);
      await render(svg, path.join(dir, `${N}-${name}.png`), opaque);
    }
    console.log(`${set}: ${fs.readdirSync(dir).length} files in ${path.relative(process.cwd(), dir)}`);
  }
  // the control panel's own copies (small SVGs for the page, PNG icons for tabs and phones)
  fs.mkdirSync(WEB, { recursive: true });
  const web = {
    "favicon.svg": A.badge(64, LIVE),
    "badge.svg": A.badge(128, LIVE),
    "logo.svg": A.logo(A.INK_DARK_BG, 64, LIVE),
    "logo-light.svg": A.logo(A.INK_LIGHT_BG, 64, LIVE),
    "stacked.svg": A.stacked(A.INK_DARK_BG, 160, LIVE),
    "wall.svg": A.icon(160, LIVE, "", 70), // the sign-in backdrop tile: the badge with room around it
  };
  for (const [name, svg] of Object.entries(web)) fs.writeFileSync(path.join(WEB, name), svg);
  await render(A.badge(32, LIVE), path.join(WEB, "icon-32.png"), false);
  for (const px of [180, 192, 512]) await render(A.icon(px, LIVE, SLATE), path.join(WEB, `icon-${px}.png`), true);
  console.log(`web/public/brand: ${fs.readdirSync(WEB).join(", ")} (live: ${LIVE})`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
