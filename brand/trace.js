// Traces the two Hyper.EX.69 bunny badges (the user's Turbologo artwork, 9 Dec 2026) into SVG paths.
//   source/bunny-button-eyes.png  symmetric bunny with button eyes and a nose  -> paths.json "buttonEyes" (mirrored, so exact)
//   source/bunny-torn-ear.png     torn ear, moon and X eyes                    -> paths.json "tornEar"
// Both sit on the same three grey rings as the earlier skull badge. Paths are in badge units:
// centre 0,0, outer ring radius 100. The lettering is the one already traced for the client
// (hyperex69/brand/final/paths.json), copied in as "word".
// The watermark is faint (about ±12 levels) and the editor's blue selection box is painted over,
// so a threshold half-way between the grey and the white drops both.
// Run: node updated-superadmin/brand/trace.js
const fs = require("fs");
const path = require("path");
const { chromium } = require(path.join(__dirname, "..", "..", "hyperex69", "updated-app", "node_modules", "playwright-core"));

const SRC = path.join(__dirname, "source");
const LEVEL = 150; // white vs. everything else (rings ≤ 100, white ≥ 230)

const readPixels = async (page, file) => {
  const data = fs.readFileSync(path.join(SRC, file)).toString("base64");
  const out = await page.evaluate(async (d) => {
    const img = new Image();
    img.src = `data:image/png;base64,${d}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const x = c.getContext("2d");
    x.drawImage(img, 0, 0);
    const id = x.getImageData(0, 0, c.width, c.height).data;
    let bin = "";
    for (let i = 0; i < id.length; i += 1) bin += String.fromCharCode(id[i]);
    return { W: c.width, H: c.height, rgba: btoa(bin) };
  }, data);
  return { W: out.W, H: out.H, rgba: Buffer.from(out.rgba, "base64") };
};

/** Whiteness (min of r, g, b), with the blue selection box painted over from its neighbours. */
const whiteness = ({ W, H, rgba }) => {
  const w = new Float32Array(W * H);
  const blue = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i += 1) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    w[i] = Math.min(r, g, b);
    blue[i] = b - r > 40 && b - g > 40 ? 1 : 0;
  }
  for (let pass = 0; pass < 3; pass += 1) {
    for (let y = 1; y < H - 1; y += 1) for (let x = 1; x < W - 1; x += 1) {
      const i = y * W + x;
      if (!blue[i]) continue;
      let s = 0, n = 0;
      for (const j of [i - 1, i + 1, i - W, i + W]) if (!blue[j]) s += w[j], n += 1;
      if (n) w[i] = s / n, blue[i] = 0;
    }
  }
  return w;
};

/** The rings: centre and outer radius, from the darkest ring's extent (pixels 40..110, not white). */
const findRing = (w, W, H) => {
  // a run of at least 12 ring-grey pixels (the lettering's soft edges and the watermark never make one)
  const grey = (v) => v >= 42 && v <= 110;
  let x0 = W, x1 = 0, y0 = H;
  const m = 8; // skip the white frame at the image edge
  for (let y = m; y < H - m; y += 1) {
    let run = 0;
    for (let x = m; x < W - m; x += 1) {
      run = grey(w[y * W + x]) ? run + 1 : 0;
      if (run === 12) { if (x - 11 < x0) x0 = x - 11; if (y < y0) y0 = y; break; }
    }
    run = 0;
    for (let x = W - m - 1; x >= m; x -= 1) {
      run = grey(w[y * W + x]) ? run + 1 : 0;
      if (run === 12) { if (x + 11 > x1) x1 = x + 11; break; }
    }
  }
  const r = (x1 - x0 + 1) / 2;
  return { cx: (x0 + x1) / 2, cy: y0 - 0.5 + r, r }; // pixel-centre coordinates
};

/** The bunny's rows: from the ring's top-ish down to the first empty row above the lettering. */
const bunnyBox = (w, W, H, ring) => {
  const xa = Math.floor(ring.cx - ring.r), xb = Math.ceil(ring.cx + ring.r);
  const rowWhite = (y) => { let n = 0; for (let x = xa; x <= xb; x += 1) if (w[y * W + x] > LEVEL) n += 1; return n; };
  let y = Math.floor(ring.cy - ring.r * 1.3);
  while (y < H && rowWhite(y) === 0) y += 1;
  const top = y;
  while (y < H && rowWhite(y) > 0) y += 1;
  return { x0: xa, x1: xb, y0: top - 2, y1: y + 1 };
};

/** Mirror axis (2c an integer) where the bunny matches itself best; then the left half mirrored. */
const symmetrize = (w, W, box) => {
  let best = null;
  for (let c2 = Math.round(2 * (box.x0 + (box.x1 - box.x0) * 0.4)); c2 <= 2 * (box.x0 + (box.x1 - box.x0) * 0.6); c2 += 1) {
    let d = 0;
    for (let y = box.y0; y <= box.y1; y += 2) for (let x = box.x0; x <= box.x1; x += 1) {
      const xm = c2 - x;
      if (xm < box.x0 || xm > box.x1) continue;
      d += Math.abs((w[y * W + x] > LEVEL) - (w[y * W + xm] > LEVEL));
    }
    if (!best || d < best.d) best = { c2, d };
  }
  const out = Float32Array.from(w);
  for (let y = box.y0; y <= box.y1; y += 1) for (let x = box.x0; x <= box.x1; x += 1) {
    if (x * 2 > best.c2) out[y * W + x] = w[y * W + (best.c2 - x)];
  }
  return { field: out, axis: best.c2 / 2 };
};

/** Marching squares at LEVEL inside the box: closed polygons with sub-pixel corners. */
const contours = (f, W, box) => {
  const X0 = box.x0, Y0 = box.y0, CW = box.x1 - box.x0, CH = box.y1 - box.y0;
  const v = (x, y) => (x < X0 || y < Y0 || x > box.x1 || y > box.y1 ? 0 : f[y * W + x]);
  const lerp = (a, b) => (LEVEL - a) / (b - a);
  // edge points keyed by "x,y,e" (e: 0 top edge of the cell, 1 left edge)
  const pt = (x, y, e) => (e === 0 ? [x + lerp(v(x, y), v(x + 1, y)), y] : [x, y + lerp(v(x, y), v(x, y + 1))]);
  const segs = new Map();
  const add = (a, b) => segs.set(a, b);
  for (let y = Y0 - 1; y <= Y0 + CH; y += 1) for (let x = X0 - 1; x <= X0 + CW; x += 1) {
    const a = v(x, y) > LEVEL, b = v(x + 1, y) > LEVEL, c = v(x + 1, y + 1) > LEVEL, d = v(x, y + 1) > LEVEL;
    const T = `${x},${y},0`, R = `${x + 1},${y},1`, B = `${x},${y + 1},0`, L = `${x},${y},1`;
    // inside on the left of each segment (outer contours run clockwise in screen space)
    switch ((a ? 8 : 0) | (b ? 4 : 0) | (c ? 2 : 0) | (d ? 1 : 0)) {
      case 1: add(B, L); break;
      case 2: add(R, B); break;
      case 3: add(R, L); break;
      case 4: add(T, R); break;
      case 5: add(T, L); add(B, R); break;
      case 6: add(T, B); break;
      case 7: add(T, L); break;
      case 8: add(L, T); break;
      case 9: add(B, T); break;
      case 10: add(L, B); add(R, T); break;
      case 11: add(R, T); break;
      case 12: add(L, R); break;
      case 13: add(B, R); break;
      case 14: add(L, B); break;
      default: break;
    }
  }
  const polys = [];
  while (segs.size) {
    const [start] = segs.keys();
    const ring = [];
    let k = start;
    while (segs.has(k)) {
      const [x, y, e] = k.split(",").map(Number);
      ring.push(pt(x, y, +e));
      const next = segs.get(k);
      segs.delete(k);
      k = next;
    }
    if (ring.length > 6) polys.push(ring);
  }
  return polys;
};

const area = (p) => p.reduce((s, [x, y], i) => { const [u, w] = p[(i + 1) % p.length]; return s + x * w - u * y; }, 0) / 2;

/** Light smoothing that keeps corners (where the outline turns sharply over a few points). */
const smooth = (p) => {
  const n = p.length;
  const turn = (i, k) => {
    const a = p[(i - k + n) % n], b = p[i], c = p[(i + k) % n];
    const u = [b[0] - a[0], b[1] - a[1]], w = [c[0] - b[0], c[1] - b[1]];
    const cos = (u[0] * w[0] + u[1] * w[1]) / (Math.hypot(...u) * Math.hypot(...w) || 1);
    return Math.acos(Math.max(-1, Math.min(1, cos)));
  };
  const corner = p.map((_, i) => turn(i, 3) > 1.0);
  let q = p;
  for (let it = 0; it < 3; it += 1) {
    q = q.map((pt, i) => {
      if (corner[i]) return pt;
      const a = q[(i - 1 + n) % n], c = q[(i + 1) % n];
      return [(a[0] + 2 * pt[0] + c[0]) / 4, (a[1] + 2 * pt[1] + c[1]) / 4];
    });
  }
  return { q, corner };
};

/** Douglas-Peucker on a closed ring, always keeping corners. */
const simplify = (p, corner, eps) => {
  const keep = new Uint8Array(p.length);
  const anchors = corner.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
  if (anchors.length < 2) anchors.splice(0, anchors.length, 0, Math.floor(p.length / 3), Math.floor((2 * p.length) / 3));
  const dp = (i, j) => {
    const n = p.length;
    const a = p[i % n], b = p[j % n];
    let far = -1, dmax = 0;
    for (let k = i + 1; k < j; k += 1) {
      const c = p[k % n];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const d = Math.abs(dy * c[0] - dx * c[1] + b[0] * a[1] - b[1] * a[0]) / (Math.hypot(dx, dy) || 1);
      if (d > dmax) dmax = d, far = k;
    }
    if (dmax > eps) { keep[far % n] = 1; dp(i, far); dp(far, j); }
  };
  for (const a of anchors) keep[a] = 1;
  for (let k = 0; k < anchors.length; k += 1) {
    const i = anchors[k], j = k + 1 < anchors.length ? anchors[k + 1] : anchors[0] + p.length;
    dp(i, j);
  }
  return p.map((pt, i) => (keep[i] ? { pt, corner: corner[i] } : null)).filter(Boolean);
};

/** Closed path: smooth points as Catmull-Rom cubics, corners as sharp joins. */
const toPath = (nodes, map) => {
  const n = nodes.length;
  const P = nodes.map((o) => map(o.pt));
  const f = (v) => +v.toFixed(2);
  let d = `M${f(P[0][0])} ${f(P[0][1])}`;
  for (let i = 0; i < n; i += 1) {
    const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    const t1 = nodes[i].corner ? [0, 0] : [(p2[0] - p0[0]) / 6, (p2[1] - p0[1]) / 6];
    const t2 = nodes[(i + 1) % n].corner ? [0, 0] : [(p3[0] - p1[0]) / 6, (p3[1] - p1[1]) / 6];
    if (!t1[0] && !t1[1] && !t2[0] && !t2[1]) d += `L${f(p2[0])} ${f(p2[1])}`;
    else d += `C${f(p1[0] + t1[0])} ${f(p1[1] + t1[1])} ${f(p2[0] - t2[0])} ${f(p2[1] - t2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return `${d}Z`;
};

const trace = async (page, file, { mirror }) => {
  const img = await readPixels(page, file);
  let field = whiteness(img);
  const ring = findRing(field, img.W, img.H);
  const box = bunnyBox(field, img.W, img.H, ring);
  let axis = null;
  if (mirror) ({ field, axis } = symmetrize(field, img.W, box));
  const polys = contours(field, img.W, box).filter((p) => Math.abs(area(p)) > 6);
  const s = 100 / ring.r;
  // with a mirror axis, centre the bunny exactly on the rings' centre line
  const cx = axis ?? ring.cx;
  const map = ([x, y]) => [(x - cx) * s, (y - ring.cy) * s];
  const d = polys.map((p) => { const { q, corner } = smooth(p); return toPath(simplify(q, corner, 0.22), map); }).join("");
  const xs = polys.flat().map(([x]) => map([x, 0])[0]), ys = polys.flat().map(([, y]) => map([0, y])[1]);
  console.log(`${file}: ring centre ${ring.cx.toFixed(1)},${ring.cy.toFixed(1)} r ${ring.r.toFixed(1)}${axis !== null ? `, mirror at ${axis}` : ""}; ${polys.length} outlines; bunny x ${Math.min(...xs).toFixed(1)}..${Math.max(...xs).toFixed(1)}, y ${Math.min(...ys).toFixed(1)}..${Math.max(...ys).toFixed(1)}`);
  return { d, top: Math.min(...ys), bottom: Math.max(...ys) };
};

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  const buttonEyes = await trace(page, "bunny-button-eyes.png", { mirror: true });
  const tornEar = await trace(page, "bunny-torn-ear.png", { mirror: false });
  await browser.close();
  const old = require(path.join(__dirname, "..", "..", "hyperex69", "brand", "final", "paths.json"));
  const out = {
    note: "Badge units: centre 0,0, outer ring radius 100. Bunnies traced from source/ (9 Dec 2026); word from hyperex69/brand/final/paths.json.",
    buttonEyes: buttonEyes.d, buttonEyesTop: +buttonEyes.top.toFixed(2),
    tornEar: tornEar.d, tornEarTop: +tornEar.top.toFixed(2),
    word: old.word, wordW: old.wordW, wordH: old.wordH,
  };
  fs.writeFileSync(path.join(__dirname, "paths.json"), `${JSON.stringify(out)}\n`);
  console.log("paths.json written");
})().catch((e) => { console.error(e); process.exit(1); });
