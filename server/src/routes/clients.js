const express = require("express");

const { allow, audit } = require("../auth");
const svc = require("../clients.service");
const { Audit, Client, Invoice } = require("../models");
const panel = require("../panel");

const router = express.Router();

const bad = (res, message, status = 400) => res.status(status).json({ status: false, message });

// Fields people may set on a client (code and key are handled separately).
const editable = (body) => {
  const out = {};
  for (const key of ["name", "model", "product", "notes"]) if (body[key] !== undefined) out[key] = body[key];
  if (Array.isArray(body.tags)) out.tags = body.tags.map(String).map((t) => t.trim()).filter(Boolean).slice(0, 20);
  for (const group of ["domains", "contact", "plan"]) {
    if (body[group] && typeof body[group] === "object") for (const [k, v] of Object.entries(body[group])) out[`${group}.${k}`] = v;
  }
  return out;
};

/** Loads `:id` (id or code) into req.client. */
const load = async (req, res, next) => {
  const id = req.params.id;
  const client = /^[a-f0-9]{24}$/.test(id) ? await Client.findById(id) : await Client.findOne({ code: id });
  if (!client) return bad(res, "Client not found.", 404);
  req.client = client;
  next();
};

const outstandingByClient = async () => {
  const rows = await Invoice.aggregate([
    { $match: { status: "issued" } },
    { $group: { _id: "$client", due: { $sum: { $subtract: ["$total", "$paid_amount"] } }, overdue: { $sum: { $cond: [{ $lt: ["$due_at", new Date()] }, { $subtract: ["$total", "$paid_amount"] }, 0] } } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), { due: Math.round(r.due * 100) / 100, overdue: Math.round(r.overdue * 100) / 100 }]));
};

router.get("/clients", allow("clients.read"), async (req, res) => {
  const filter = req.query.archived === "true" ? {} : { archived: false };
  const [rows, owed] = await Promise.all([Client.find(filter).sort({ name: 1 }), outstandingByClient()]);
  res.json({ status: true, data: rows.map((c) => svc.view(c, { billing: owed.get(String(c._id)) ?? { due: 0, overdue: 0 } })) });
});

router.post("/clients", allow("clients.manage"), async (req, res) => {
  const body = req.body ?? {};
  const code = String(body.code ?? "").toLowerCase().trim();
  if (!svc.CODE.test(code)) return bad(res, "code: 2-31 lowercase letters, digits or dashes (it becomes the panel's PLATFORM_CLIENT_CODE).");
  if (!body.name) return bad(res, "name is required.");
  const api = svc.checkApiUrl(body.api_url);
  if (api.error) return bad(res, api.error);
  if (await Client.exists({ code })) return bad(res, "That code is taken.");
  const { key, key_enc } = svc.fresh();
  const client = new Client({ code, api_url: api.url, key_enc, name: body.name });
  client.set(editable(body));
  await client.save();
  audit(req, "client.create", { client: client._id, detail: { code, model: client.model } });
  res.status(201).json({ status: true, data: { client: svc.view(client), platform_key: key, env: svc.envFor(code, key) } });
});

router.get("/clients/:id", allow("clients.read"), load, async (req, res) => {
  const owed = await outstandingByClient();
  res.json({ status: true, data: svc.view(req.client, { billing: owed.get(String(req.client._id)) ?? { due: 0, overdue: 0 } }) });
});

router.patch("/clients/:id", allow("clients.manage"), load, async (req, res) => {
  const changes = editable(req.body ?? {});
  if (req.body?.api_url !== undefined) {
    const api = svc.checkApiUrl(req.body.api_url);
    if (api.error) return bad(res, api.error);
    changes.api_url = api.url;
  }
  req.client.set(changes);
  await req.client.save();
  audit(req, "client.update", { client: req.client._id, detail: { fields: Object.keys(changes) } });
  res.json({ status: true, data: svc.view(req.client) });
});

// A new key: the panel's .env must get it too (until then the panel refuses this control panel).
router.post("/clients/:id/rotate-key", allow("clients.keys"), load, async (req, res) => {
  const { key, key_enc } = svc.fresh();
  req.client.key_enc = key_enc;
  req.client.key_rotated_at = new Date();
  await req.client.save();
  audit(req, "client.rotate_key", { client: req.client._id });
  res.json({ status: true, data: { platform_key: key, env: svc.envFor(req.client.code, key) } });
});

router.post("/clients/:id/archive", allow("clients.archive"), load, async (req, res) => {
  req.client.archived = req.body?.archived !== false;
  await req.client.save();
  audit(req, req.client.archived ? "client.archive" : "client.unarchive", { client: req.client._id });
  res.json({ status: true, data: svc.view(req.client) });
});

// ---- Live: health, the switch, reports, the client's admins, its log ----

router.post("/clients/:id/check", allow("clients.read"), load, async (req, res) => {
  const r = await panel.check(req.client, req.user.email);
  res.json({ status: true, data: { status: r.status, info: r.info, error: r.error } });
});

router.post("/health", allow("clients.read"), async (req, res) => {
  const clients = await svc.pick("all");
  const results = await panel.forEachClient(clients, (c) => panel.check(c, req.user.email));
  res.json({ status: true, data: clients.map((c, i) => ({ id: String(c._id), code: c.code, name: c.name, status: results[i].status, error: results[i].error })) });
});

router.put("/clients/:id/state", allow("state.change"), load, async (req, res) => {
  const { level, reason = "", message = "" } = req.body ?? {};
  if (!svc.LEVELS.includes(level)) return bad(res, `level must be one of: ${svc.LEVELS.join(", ")}`);
  if (level !== "active" && !String(reason).trim()) return bad(res, "Give a reason (it is kept in both logs).");
  const r = await svc.setLevel(req.client, { level, reason, message, actor: req.user.email, auditIp: req.ip });
  if (!r.ok) return bad(res, r.error, 502);
  // A manual change takes over from a billing lock.
  if (req.client.billing_lock) await Client.updateOne({ _id: req.client._id }, { $set: { billing_lock: null } });
  res.json({ status: true, message: `${req.client.name} is now ${level.replace("_", " ")}.`, data: r.state });
});

const pass = (res, r) => (r.ok ? res.json(r.data) : res.status(panel.relayStatus(r.status)).json({ status: false, message: r.error }));

router.get("/clients/:id/info", allow("clients.read"), load, async (req, res) => pass(res, await panel.call(req.client, { path: "/api/v1/platform/info", actor: req.user.email })));

router.get("/clients/:id/report", allow("reports.read"), load, async (req, res) => {
  const q = new URLSearchParams({ from: String(req.query.from ?? ""), to: String(req.query.to ?? "") });
  pass(res, await panel.call(req.client, { path: `/api/v1/platform/report?${q}`, actor: req.user.email, timeoutMs: 30000 }));
});

router.get("/clients/:id/admins", allow("panel.read"), load, async (req, res) => pass(res, await panel.call(req.client, { path: "/api/v1/platform/admins", actor: req.user.email })));

router.post("/clients/:id/admins", allow("panel.operate"), load, async (req, res) => {
  const r = await panel.call(req.client, { method: "POST", path: "/api/v1/platform/admins", body: req.body ?? {}, actor: req.user.email });
  audit(req, "client.admin_create", { client: req.client._id, detail: { email: req.body?.email, ok: r.ok } });
  pass(res, r);
});

router.patch("/clients/:id/admins/:adminId", allow("panel.operate"), load, async (req, res) => {
  if (!/^[a-f0-9]{24}$/.test(req.params.adminId)) return bad(res, "Unknown admin.", 404);
  const r = await panel.call(req.client, { method: "PATCH", path: `/api/v1/platform/admins/${req.params.adminId}`, body: req.body ?? {}, actor: req.user.email });
  audit(req, "client.admin_update", { client: req.client._id, detail: { admin: req.params.adminId, fields: Object.keys(req.body ?? {}), ok: r.ok } });
  pass(res, r);
});

// The client's brand (name, theme, accent colour, logo, support contacts), kept on its panel.
router.get("/clients/:id/brand", allow("panel.read"), load, async (req, res) => pass(res, await panel.call(req.client, { path: "/api/v1/platform/brand", actor: req.user.email })));

router.put("/clients/:id/brand", allow("panel.operate"), load, async (req, res) => {
  const r = await panel.call(req.client, { method: "PUT", path: "/api/v1/platform/brand", body: req.body ?? {}, actor: req.user.email });
  audit(req, "client.brand", { client: req.client._id, detail: { fields: Object.keys(req.body ?? {}), ok: r.ok } });
  pass(res, r);
});

// The panel's own log of what was done through this control panel, and ours.
router.get("/clients/:id/logs", allow("audit.read"), load, async (req, res) => {
  const [theirs, ours] = await Promise.all([
    panel.call(req.client, { path: "/api/v1/platform/logs?limit=200", actor: req.user.email }),
    Audit.find({ client: req.client._id }).sort({ createdAt: -1 }).limit(200).lean(),
  ]);
  res.json({ status: true, data: { panel: theirs.ok ? theirs.data.data : [], panel_error: theirs.ok ? null : theirs.error, control: ours } });
});

module.exports = { router, load };
