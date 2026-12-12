const express = require("express");

const { allow, audit } = require("../auth");
const svc = require("../clients.service");
const { Audit, Client, Invoice, Payment, Term } = require("../models");
const panel = require("../panel");
const deals = require("../deals");
const billing = require("../billing.service");

const router = express.Router();

const bad = (res, message, status = 400) => res.status(status).json({ status: false, message });

const CONTRACT_DAYS = ["provided_on", "live_on", "billing_from", "ends_on"];

// Fields people may set on a client (code, key and API address are handled separately).
const editable = (body) => {
  const out = {};
  for (const key of ["name", "model", "product", "notes"]) if (body[key] !== undefined) out[key] = body[key];
  if (Array.isArray(body.tags)) out.tags = body.tags.map(String).map((t) => t.trim()).filter(Boolean).slice(0, 20);
  for (const group of ["domains", "contact", "plan", "contract"]) {
    if (body[group] && typeof body[group] === "object") for (const [k, v] of Object.entries(body[group])) out[`${group}.${k}`] = v;
  }
  // A phone keeps digits, dashes and one leading +.
  if (out["contact.phone"] !== undefined) out["contact.phone"] = String(out["contact.phone"] ?? "").replace(/[^\d+-]/g, "").replace(/(?!^)\+/g, "").slice(0, 20);
  // Contract days: "YYYY-MM-DD" or blank.
  for (const key of CONTRACT_DAYS) if (out[`contract.${key}`] !== undefined) out[`contract.${key}`] = deals.DAY.test(String(out[`contract.${key}`] ?? "")) ? String(out[`contract.${key}`]) : null;
  return out;
};

const checkContract = (c) => {
  const days = c?.contract ?? {};
  if (days.ends_on && days.billing_from && days.ends_on < days.billing_from) return "The contract can't end before billing starts.";
  if (days.live_on && days.provided_on && days.live_on < days.provided_on) return "It can't go live before it was provided.";
  return null;
};

/** The deal on `day`, as the lists show it. */
const dealOn = (terms, day = deals.dayIn()) => {
  const t = deals.termOn(terms, day) ?? terms[0];
  return t ? deals.termView(t) : null;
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
  if (["games", "matka"].includes(req.query.product)) filter.product = req.query.product;
  const [rows, owed] = await Promise.all([Client.find(filter).sort({ name: 1 }), outstandingByClient()]);
  const terms = await deals.termsByClient(rows);
  res.json({ status: true, data: rows.map((c) => svc.view(c, { billing: owed.get(String(c._id)) ?? { due: 0, overdue: 0 }, deal: dealOn(terms.get(String(c._id))) })) });
});

router.post("/clients", allow("clients.manage"), async (req, res) => {
  deals.touch();
  const body = req.body ?? {};
  const code = String(body.code ?? "").toLowerCase().trim();
  if (!svc.CODE.test(code)) return bad(res, "code: 2-31 lowercase letters, digits or dashes (it becomes the panel's PLATFORM_CLIENT_CODE).");
  if (!body.name) return bad(res, "name is required.");
  const api = svc.checkApiUrl(body.api_url);
  if (api.error) return bad(res, api.error);
  const base = svc.checkApiBase(body.api_base);
  if (base.error) return bad(res, base.error);
  const sites = svc.checkSites(body.sites);
  if (sites.error) return bad(res, sites.error);
  if (await Client.exists({ code })) return bad(res, "That code is taken.");
  const settings = await deals.billingSettings();
  // The first deal: as sent, else the standard one; it starts when billing does.
  let term = null;
  if (body.term !== undefined || !body.plan?.share_percent) {
    const checked = deals.checkTerm({ ...(body.term ?? {}), ...(body.model === "sold" && body.term?.our_share === undefined ? { our_share: 0 } : {}) }, settings, { needDate: false });
    if (checked.error) return bad(res, checked.error);
    term = checked.term;
  }
  const { key, key_enc } = svc.fresh();
  const client = new Client({ code, api_url: api.url, api_base: base.base, key_enc, name: body.name, sites: sites.sites });
  client.set({ "plan.cycle": settings.cycle, "plan.currency": settings.currency, "plan.due_days": settings.due_days, "plan.grace_days": settings.grace_days, "plan.overdue_action": settings.overdue_action });
  client.set(editable(body));
  const problem = checkContract(client);
  if (problem) return bad(res, problem);
  await client.save();
  if (term) {
    const w = deals.billingWindow(client);
    await Term.create({ ...term, client: client._id, effective_from: body.term?.effective_from && deals.DAY.test(body.term.effective_from) ? body.term.effective_from : w.from ?? deals.dayIn(), by: req.user.email });
  }
  audit(req, "client.create", { client: client._id, detail: { code, model: client.model, product: client.product, our_share: term?.our_share ?? null, sites: sites.sites.map((s) => s.key) } });
  res.status(201).json({ status: true, data: { client: svc.view(client), platform_key: key, env: svc.envFor(code, key) } });
});

router.get("/clients/:id", allow("clients.read"), load, async (req, res) => {
  const [owed, terms] = await Promise.all([outstandingByClient(), deals.termsOf(req.client)]);
  res.json({ status: true, data: svc.view(req.client, { billing: owed.get(String(req.client._id)) ?? { due: 0, overdue: 0 }, deal: dealOn(terms), billing_window: deals.billingWindow(req.client) }) });
});

router.patch("/clients/:id", allow("clients.manage"), load, async (req, res) => {
  deals.touch();
  const changes = editable(req.body ?? {});
  if (req.body?.api_url !== undefined) {
    const api = svc.checkApiUrl(req.body.api_url);
    if (api.error) return bad(res, api.error);
    changes.api_url = api.url;
  }
  if (req.body?.api_base !== undefined) {
    const base = svc.checkApiBase(req.body.api_base);
    if (base.error) return bad(res, base.error);
    changes.api_base = base.base;
  }
  if (req.body?.sites !== undefined) {
    const sites = svc.checkSites(req.body.sites);
    if (sites.error) return bad(res, sites.error);
    changes.sites = sites.sites;
  }
  req.client.set(changes);
  const problem = checkContract(req.client);
  if (problem) return bad(res, problem);
  await req.client.save();
  audit(req, "client.update", { client: req.client._id, detail: { fields: Object.keys(changes) } });
  res.json({ status: true, data: svc.view(req.client) });
});

// ---- The deal: our share and theirs from a day on ----

router.get("/clients/:id/terms", allow("billing.read"), load, async (req, res) => {
  const terms = await deals.termsOf(req.client);
  // A deal that already has invoices on or after its start can't be taken back (void them first).
  const billedTo = (await Invoice.findOne({ client: req.client._id, status: { $ne: "void" }, "period.to": { $ne: null } }).sort({ "period.to": -1 }).select("period").lean())?.period?.to ?? null;
  res.json({ status: true, data: { terms: terms.map((t) => ({ ...deals.termView(t), locked: Boolean(billedTo && t.effective_from <= billedTo) })), current: dealOn(terms), billed_to: billedTo } });
});

router.post("/clients/:id/terms", allow("billing.manage"), load, async (req, res) => {
  deals.touch();
  const checked = deals.checkTerm(req.body, await deals.billingSettings());
  if (checked.error) return bad(res, checked.error);
  const term = checked.term;
  const clash = await Invoice.findOne({ client: req.client._id, status: { $ne: "void" }, "period.to": { $gte: term.effective_from } }).select("number").lean();
  if (clash) return bad(res, `${clash.number} already covers days from ${term.effective_from}. Void it first, or start the new deal after it.`);
  // A client made before dated deals: its plan becomes its first deal, from the start, so
  // the days before the new one keep what was agreed then.
  if (!(await Term.exists({ client: req.client._id }))) {
    const old = deals.legacyTerm(req.client);
    const start = deals.billingWindow(req.client).from ?? "2000-01-01";
    if ((old.our_share > 0 || old.fee > 0 || old.minimum > 0) && start < term.effective_from) {
      const { legacy, ...plan } = old;
      await Term.create({ ...plan, client: req.client._id, effective_from: start, by: "plan" });
    }
  }
  await Term.findOneAndUpdate({ client: req.client._id, effective_from: term.effective_from }, { $set: { ...term, by: req.user.email } }, { upsert: true, new: true, runValidators: true });
  // Kept in step for anything still reading the plan.
  const current = deals.termOn(await deals.termsOf(req.client), deals.dayIn());
  if (current && !current.legacy) await Client.updateOne({ _id: req.client._id }, { $set: { "plan.share_percent": current.our_share, "plan.share_basis": current.basis } });
  audit(req, "client.deal", { client: req.client._id, detail: term });
  res.status(201).json({ status: true, message: `From ${term.effective_from}: ${term.our_share}% ours, ${100 - term.our_share}% theirs.` });
});

router.delete("/clients/:id/terms/:termId", allow("billing.manage"), load, async (req, res) => {
  deals.touch();
  if (!/^[a-f0-9]{24}$/.test(req.params.termId)) return bad(res, "Deal not found.", 404);
  const term = await Term.findOne({ _id: req.params.termId, client: req.client._id });
  if (!term) return bad(res, "Deal not found.", 404);
  const clash = await Invoice.findOne({ client: req.client._id, status: { $ne: "void" }, "period.to": { $gte: term.effective_from } }).select("number").lean();
  if (clash) return bad(res, `${clash.number} was worked out with this deal. Void it first.`);
  await term.deleteOne();
  const current = deals.termOn(await deals.termsOf(req.client), deals.dayIn());
  if (current && !current.legacy) await Client.updateOne({ _id: req.client._id }, { $set: { "plan.share_percent": current.our_share, "plan.share_basis": current.basis } });
  audit(req, "client.deal_remove", { client: req.client._id, detail: { effective_from: term.effective_from, our_share: term.our_share } });
  res.json({ status: true, message: "Deal removed." });
});

// Their earnings and the split for any days, worked out live (nothing is saved).
router.get("/clients/:id/share", allow("billing.read"), load, async (req, res) => {
  const { from, to } = req.query;
  if (!deals.DAY.test(String(from)) || !deals.DAY.test(String(to)) || from > to) return bad(res, "from and to as YYYY-MM-DD.");
  if (deals.daysIn(from, to) > 92) return bad(res, "At most 92 days at a time.");
  const out = await billing.compute(req.client, from, to, { actor: req.user.email });
  if (out.error) return bad(res, out.error, 502);
  res.json({ status: true, data: out });
});

// Everything billed and paid, oldest first, with the running balance.
router.get("/clients/:id/statement", allow("billing.read"), load, async (req, res) => {
  const [invoices, payments] = await Promise.all([
    Invoice.find({ client: req.client._id, status: { $in: ["issued", "paid"] } }).lean(),
    Payment.find({ client: req.client._id }).populate("invoice", "number").lean(),
  ]);
  const rows = [
    ...invoices.map((i) => ({ at: i.issued_at ?? i.createdAt, kind: "invoice", ref: i.number, id: String(i._id), text: i.period?.from ? `For ${deals.label(i.period.from, i.period.to)}` : i.lines.map((l) => l.label).join(", "), debit: i.total, credit: 0 })),
    ...payments.map((p) => ({ at: p.received_at, kind: "payment", ref: p.reference || p.method.toUpperCase(), id: String(p._id), text: p.invoice?.number ? `Against ${p.invoice.number}` : "On account", debit: 0, credit: p.amount })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  let balance = 0;
  for (const row of rows) row.balance = balance = billing.round2(balance + row.debit - row.credit);
  res.json({ status: true, data: { rows, balance } });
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
