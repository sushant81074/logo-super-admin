const express = require("express");

const { audit, can } = require("../auth");
const { load } = require("./clients");
const panel = require("../panel");

// /api/clients/:id/panel/* — the client's own admin panel, run from here.
//
// The admin panel is built in control mode (updated-admin: `npm run
// build:control`) and served at /panel-admin/?client=<id>. Its API calls come
// here and are forwarded to that client's panel, signed with the client's key
// and named after the person signed in here, so every admin tool of every
// client works from one place without a password for each panel.
//   - /api/v1/... : admin tools only (the panel refuses anything else from
//     this channel); its own /platform routes are not reachable this way.
//     Reading needs panel.read, changing anything panel.operate.
//   - anything else (uploaded images, card art): fetched and passed through.
const router = express.Router();

const queryString = (query) => {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) for (const one of [].concat(value)) if (one != null) params.append(name, String(one));
  const text = params.toString();
  return text ? `?${text}` : "";
};

router.all("/clients/:id/panel/*", load, async (req, res) => {
  const rest = `/${req.params[0]}`;
  // Sealed requests carry their query inside the envelope (src/channel.js), not in the address.
  const query = req.channel ? queryString(req.query) : req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
  // Uploaded files and the brand's images (the panels serve them under their API) are
  // fetched like any asset.
  const asset = !rest.startsWith("/api/v1/") || /^\/api\/v1\/(uploads|brand|common\/brand)\//.test(rest);
  if (asset) {
    if (req.method !== "GET" || !can(req.user, "panel.read")) return res.status(403).json({ status: false, message: "Not allowed." });
    try {
      const upstream = await fetch(`${req.client.api_url}${panel.pathFor(req.client, rest)}${query}`, { signal: AbortSignal.timeout(15000) });
      res.status(upstream.status);
      for (const header of ["content-type", "cache-control", "last-modified", "etag"]) {
        const value = upstream.headers.get(header);
        if (value) res.setHeader(header, value);
      }
      // A client's file is served from this panel's own address: whatever it is (an SVG
      // with a script in it, say), it must not run here.
      res.setHeader("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(Buffer.from(await upstream.arrayBuffer()));
    } catch {
      return res.status(502).end();
    }
  }
  if (rest.startsWith("/api/v1/platform/")) return res.status(403).json({ status: false, message: "Use the control panel's own pages for this." });
  const writing = !["GET", "HEAD"].includes(req.method);
  if (!can(req.user, writing ? "panel.operate" : "panel.read")) return res.status(403).json({ status: false, message: "Your role can't change a client's panel." });
  if (req.is("multipart/form-data")) return res.status(415).json({ status: false, message: "File uploads can't be made through the control panel yet. Use the client's own admin panel for this." });

  const raw = writing ? (req.rawBody ? req.rawBody.toString("utf8") : "") : undefined;
  const r = await panel.call(req.client, { method: req.method, path: `${rest}${query}`, raw: raw ?? "", actor: req.user.email, timeoutMs: 30000 });
  if (writing) audit(req, "panel.call", { client: req.client._id, detail: { method: req.method, path: rest, status: r.status, ok: r.ok } });
  if (r.status === 0) return res.status(502).json({ status: false, message: r.error });
  // The panel's own refusals of this channel (a bad signature) are not the person's sign-in ending.
  const status = r.status === 401 ? 502 : r.status;
  res.status(status);
  // Over the channel every answer is sealed, text included.
  return typeof r.data === "string" && !req.channel ? res.send(r.data) : res.json(r.data);
});

module.exports = router;
