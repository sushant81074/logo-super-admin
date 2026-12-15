const express = require("express");

const config = require("../config");
const { allow, audit } = require("../auth");
const { Client } = require("../models");
const { relayStatus } = require("../panel");

// Sports and fantasy across clients: the central sportsbook's provider API
// (updated-sportsbook, src/provider/http.ts), called with SPORTSBOOK_PROVIDER_KEY.
// Each client panel with sports is a "tenant" there; Client.sports_tenant links the two.
// The live console (bets, the book, switches, limits, contests) talks to the
// sportsbook's socket directly with a 10-minute provider session from here.

const router = express.Router();
const sb = config.sportsbook;
const TENANT_ID = /^[a-z0-9][a-z0-9_-]{1,39}$/;

const notSetUp = (res) => res.status(503).json({ status: false, message: "The sportsbook isn't set up here (SPORTSBOOK_URL and SPORTSBOOK_PROVIDER_KEY in the server's .env)." });

/** One provider call. Returns { ok, status, data, message }. */
const provider = async (req, method, path, body) => {
  try {
    const res = await fetch(`${sb.url}/provider${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-provider-key": sb.providerKey,
        ...(method === "GET" ? {} : { "x-actor-name": encodeURIComponent(req.user.email), "x-actor-id": String(req.user._id) }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok && json.status !== false, status: res.status, data: json.data, message: json.message ?? `Sportsbook answered ${res.status}.`, code: json.code };
  } catch (error) {
    return { ok: false, status: 0, message: `Can't reach the sportsbook (${error.cause?.code ?? error.message}).` };
  }
};

const pass = (res, r, extra) => (r.ok ? res.status(r.status === 201 ? 201 : 200).json({ status: true, data: extra ? extra(r.data) : r.data }) : res.status(relayStatus(r.status)).json({ status: false, code: r.code, message: r.message }));

router.use("/sports", (req, res, next) => (sb.url && sb.providerKey ? next() : notSetUp(res)));

const clientView = (c) => ({ id: String(c._id), name: c.name, code: c.code, product: c.product, api_url: c.api_url, sports_tenant: c.sports_tenant ?? null });

// The sportsbook's clients beside ours: which panel each one is, and the games panels with none yet.
router.get("/sports/tenants", allow("panel.read"), async (req, res) => {
  const r = await provider(req, "GET", "/tenants");
  if (!r.ok) return pass(res, r);
  const clients = await Client.find({ archived: false, product: { $ne: "matka" } }).sort({ name: 1 }).lean();
  const byTenant = new Map(clients.filter((c) => c.sports_tenant).map((c) => [c.sports_tenant, c]));
  res.json({
    status: true,
    data: {
      tenants: r.data.tenants.map((t) => ({ ...t, client: byTenant.has(t.id) ? clientView(byTenant.get(t.id)) : null })),
      unlinked: clients.filter((c) => !c.sports_tenant || !r.data.tenants.some((t) => t.id === c.sports_tenant)).map(clientView),
      public_url: sb.publicUrl,
    },
  });
});

// Adds a games client to the sportsbook (or links it to a tenant that exists).
// api_key / token_secret: the client panel's SPORTSBOOK_API_KEY and SPORTS_TOKEN_SECRET.
router.post("/sports/tenants", allow("clients.manage"), async (req, res) => {
  const { client: clientId, tenant_id: tenantId, api_key: apiKey, token_secret: tokenSecret, sports_enabled: sports = true, fantasy_enabled: fantasy = true, vcricket_enabled: vcricket = true, live_enabled: live = false, link_only: linkOnly = false } = req.body ?? {};
  const client = /^[a-f0-9]{24}$/.test(String(clientId)) ? await Client.findOne({ _id: clientId, archived: false }) : null;
  if (!client) return res.status(404).json({ status: false, message: "Unknown client." });
  if (client.product === "matka") return res.status(400).json({ status: false, message: "Matka panels have no sports." });
  const id = String(tenantId || client.code).toLowerCase();
  if (!TENANT_ID.test(id)) return res.status(400).json({ status: false, message: "The sportsbook id must be 2-40 lower-case letters, digits, - or _." });
  let r;
  if (linkOnly) {
    r = await provider(req, "GET", `/tenants/${encodeURIComponent(id)}`);
  } else {
    r = await provider(req, "POST", "/tenants", {
      id,
      name: client.name,
      platform_url: client.api_url,
      ...(apiKey ? { api_key: apiKey } : {}),
      ...(tokenSecret ? { token_secret: tokenSecret } : {}),
      sports_enabled: Boolean(sports),
      fantasy_enabled: Boolean(fantasy),
      vcricket_enabled: Boolean(vcricket),
      live_enabled: Boolean(live),
    });
  }
  if (!r.ok) return pass(res, r);
  await Client.updateOne({ _id: client._id }, { $set: { sports_tenant: id } });
  audit(req, linkOnly ? "sports.tenant_link" : "sports.tenant_create", { client: client._id, detail: { tenant: id } });
  res.status(linkOnly ? 200 : 201).json({ status: true, message: linkOnly ? "Linked." : "Added to the sportsbook.", data: r.data });
});

// Sports / fantasy / virtual cricket on or off for a client, its keys, its address. Keys are never read back.
router.patch("/sports/tenants/:id", allow("clients.manage"), async (req, res) => {
  if (!TENANT_ID.test(req.params.id) && req.params.id !== "default") return res.status(404).json({ status: false, message: "Unknown sportsbook client." });
  const body = {};
  for (const key of ["name", "platform_url", "api_key", "token_secret", "sports_enabled", "fantasy_enabled", "vcricket_enabled", "live_enabled", "live_sports"]) if (req.body?.[key] !== undefined) body[key] = req.body[key];
  const r = await provider(req, "PATCH", `/tenants/${encodeURIComponent(req.params.id)}`, body);
  const client = await Client.findOne({ sports_tenant: req.params.id }).lean();
  audit(req, "sports.tenant_update", { client: client?._id ?? null, detail: { tenant: req.params.id, fields: Object.keys(body), ok: r.ok } });
  pass(res, r, (d) => d);
});

// Figures per client for a range of days (from..to inclusive, as days in UTC).
router.get("/sports/summary", allow("reports.read"), async (req, res) => {
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const { from, to } = req.query;
  if (!DAY.test(String(from)) || !DAY.test(String(to)) || from > to) return res.status(400).json({ status: false, message: "from and to must be days (YYYY-MM-DD), from not after to." });
  const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  pass(res, await provider(req, "GET", `/summary?from=${from}&to=${end}`));
});

router.get("/sports/audit", allow("audit.read"), async (req, res) => {
  const q = new URLSearchParams();
  for (const key of ["tenant_id", "before", "limit"]) if (req.query[key]) q.set(key, String(req.query[key]));
  pass(res, await provider(req, "GET", `/audit?${q}`));
});

// The virtual cricket book: for a virtual match (by the odds-collector's match id, `ref`, or the
// sportsbook's fixture id), what every client's open bets put on each outcome, and what each
// result would earn or cost the house. The Virtual cricket page shows it beside each plan.
// Reads, like the other reads here, are not written to the activity log; changing a result
// is (routes/virtual.js).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
router.get("/sports/vcricket/book", allow("panel.read"), async (req, res) => {
  const { ref, fixture_id: fixtureId } = req.query;
  if (Boolean(ref) === Boolean(fixtureId) || !UUID.test(String(ref || fixtureId))) return res.status(400).json({ status: false, message: "Send one match: ref (the odds-collector's match id) or fixture_id." });
  pass(res, await provider(req, "GET", `/vcricket/book?${ref ? `ref=${ref}` : `fixture_id=${fixtureId}`}`));
});

// The totals of several virtual matches at once (refs: up to 100 odds-collector match ids).
router.get("/sports/vcricket/books", allow("panel.read"), async (req, res) => {
  const refs = [...new Set(String(req.query.refs ?? "").split(",").map((r) => r.trim()).filter(Boolean))];
  if (refs.length > 100 || !refs.every((r) => UUID.test(r))) return res.status(400).json({ status: false, message: "refs: up to 100 match ids, comma-separated." });
  if (!refs.length) return res.json({ status: true, data: { books: [] } });
  pass(res, await provider(req, "GET", `/vcricket/books?refs=${refs.join(",")}`));
});

// A 10-minute provider session for the live console (the browser connects to the sportsbook itself).
router.post("/sports/session", allow("panel.operate"), async (req, res) => {
  const r = await provider(req, "POST", "/session", {});
  if (r.ok) audit(req, "sports.session", {});
  pass(res, r, (d) => ({ ...d, url: sb.publicUrl, ...(sb.publicPath && { path: sb.publicPath }) }));
});

module.exports = router;
