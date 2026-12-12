const express = require("express");
const mongoose = require("mongoose");

const { allow, audit } = require("../auth");
const billing = require("../billing.service");
const deals = require("../deals");
const { BillingRun, Client, Invoice, Payment } = require("../models");

const router = express.Router();
const bad = (res, message, status = 400) => res.status(status).json({ status: false, message });
const isId = (v) => mongoose.isValidObjectId(v);

const invoiceView = (inv, clients) => ({ ...inv, id: String(inv._id), client_name: clients?.get(String(inv.client))?.name ?? "", client_code: clients?.get(String(inv.client))?.code ?? "", balance: billing.round2(inv.total - (inv.paid_amount ?? 0)), overdue: inv.status === "issued" && inv.due_at && new Date(inv.due_at) < new Date() });

const clientMap = async () => new Map((await Client.find().select("name code product model").lean()).map((c) => [String(c._id), c]));

// Per client: what is owed, overdue, paid; and the whole book.
router.get("/billing/summary", allow("billing.read"), async (req, res) => {
  const [clients, invoices, payments] = await Promise.all([
    Client.find({ archived: false }).select("name code model product plan contract status billing_lock").lean(),
    Invoice.find({ status: { $in: ["issued", "paid"] } }).lean(),
    Payment.aggregate([{ $group: { _id: "$client", total: { $sum: "$amount" }, last: { $max: "$received_at" } } }]),
  ]);
  const paid = new Map(payments.map((p) => [String(p._id), p]));
  const terms = await deals.termsByClient(clients);
  const today = deals.dayIn();
  const now = Date.now();
  const rows = clients.map((c) => {
    const mine = invoices.filter((i) => String(i.client) === String(c._id));
    const open = mine.filter((i) => i.status === "issued");
    const due = billing.round2(open.reduce((s, i) => s + i.total - i.paid_amount, 0));
    const overdue = billing.round2(open.filter((i) => i.due_at && i.due_at.getTime() < now).reduce((s, i) => s + i.total - i.paid_amount, 0));
    const nextDue = open.map((i) => i.due_at).filter(Boolean).sort((a, b) => a - b)[0] ?? null;
    return {
      id: String(c._id),
      code: c.code,
      name: c.name,
      model: c.model,
      product: c.product,
      plan: c.plan,
      contract: c.contract,
      deal: (() => {
        const list = terms.get(String(c._id));
        const t = deals.termOn(list, today) ?? list[0];
        return t ? deals.termView(t) : null;
      })(),
      level: c.status?.level ?? "unknown",
      billing_lock: c.billing_lock,
      invoiced: billing.round2(mine.reduce((s, i) => s + i.total, 0)),
      paid: billing.round2(paid.get(String(c._id))?.total ?? 0),
      last_payment_at: paid.get(String(c._id))?.last ?? null,
      due,
      overdue,
      next_due_at: nextDue,
    };
  });
  const sum = (key) => billing.round2(rows.reduce((s, r) => s + r[key], 0));
  res.json({ status: true, data: { totals: { invoiced: sum("invoiced"), paid: sum("paid"), due: sum("due"), overdue: sum("overdue") }, clients: rows } });
});

// ---- Settings: the standard split, the Monday run, what goes on invoices ----

router.get("/billing/settings", allow("billing.read"), async (req, res) => res.json({ status: true, data: { settings: await deals.billingSettings(), next: await billing.nextRuns(), timezone: require("../config").timezone } }));

router.put("/billing/settings", allow("billing.manage"), async (req, res) => {
  const out = await deals.saveBillingSettings(req.body ?? {}, req.user.email);
  if (out.error) return bad(res, out.error);
  audit(req, "billing.settings", { detail: { fields: Object.keys(req.body ?? {}) } });
  res.json({ status: true, message: "Billing settings saved.", data: { settings: out.settings, next: await billing.nextRuns() } });
});

router.get("/billing/runs", allow("billing.read"), async (req, res) => res.json({ status: true, data: await BillingRun.find().sort({ createdAt: -1 }).limit(50).lean() }));

// Their earnings, our share and theirs, from the invoices (one row each), for days in `from`–`to`.
router.get("/billing/earnings", allow("billing.read"), async (req, res) => {
  const filter = { status: { $ne: "void" }, "period.from": { $ne: null } };
  if (deals.DAY.test(String(req.query.from ?? ""))) filter["period.to"] = { $gte: req.query.from };
  if (deals.DAY.test(String(req.query.to ?? ""))) filter["period.from"] = { $lte: req.query.to };
  if (req.query.client && isId(req.query.client)) filter.client = req.query.client;
  const [rows, clients] = await Promise.all([Invoice.find(filter).sort({ "period.from": -1 }).limit(2000).lean(), clientMap()]);
  const product = ["games", "matka"].includes(req.query.product) ? req.query.product : null;
  const out = rows
    .map((i) => {
      const c = clients.get(String(i.client));
      const sh = i.shares ?? {};
      const segs = sh.segments ?? [];
      return {
        id: String(i._id),
        number: i.number,
        client: String(i.client),
        client_name: c?.name ?? "",
        product: c?.product ?? "games",
        from: i.period.from,
        to: i.period.to,
        turnover: sh.totals?.turnover ?? i.basis?.turnover ?? null,
        ggr: sh.totals?.ggr ?? i.basis?.ggr ?? null,
        ngr: sh.totals?.ngr ?? i.basis?.ngr ?? null,
        split: [...new Set(segs.map((p) => `${p.our_share}/${p.their_share} ${p.basis.toUpperCase()}`))].join(", "),
        ours: sh.ours ?? 0,
        theirs: sh.theirs ?? 0,
        fees: sh.fees ?? 0,
        total: i.total,
        status: i.status,
        balance: billing.round2(i.total - (i.paid_amount ?? 0)),
      };
    })
    .filter((r) => !product || r.product === product);
  const sum = (list, key) => billing.round2(list.reduce((a, r) => a + (Number(r[key]) || 0), 0));
  const totalsOf = (list) => ({ turnover: sum(list, "turnover"), ggr: sum(list, "ggr"), ngr: sum(list, "ngr"), ours: sum(list, "ours"), theirs: sum(list, "theirs"), fees: sum(list, "fees"), invoiced: sum(list, "total"), owed: sum(list.filter((r) => r.status === "issued"), "balance") });
  const byClient = [...new Set(out.map((r) => r.client))].map((id) => {
    const mine = out.filter((r) => r.client === id);
    return { client: id, client_name: mine[0].client_name, product: mine[0].product, invoices: mine.length, ...totalsOf(mine) };
  });
  res.json({ status: true, data: { rows: out, by_client: byClient.sort((a, b) => b.ours - a.ours), totals: totalsOf(out), by_product: { games: totalsOf(out.filter((r) => r.product === "games")), matka: totalsOf(out.filter((r) => r.product === "matka")) } } });
});

router.get("/invoices", allow("billing.read"), async (req, res) => {
  const filter = {};
  if (req.query.client && isId(req.query.client)) filter.client = req.query.client;
  if (req.query.status) filter.status = String(req.query.status);
  if (req.query.month) filter.month = String(req.query.month);
  const [rows, clients] = await Promise.all([Invoice.find(filter).sort({ createdAt: -1 }).limit(500).lean(), clientMap()]);
  res.json({ status: true, data: rows.map((r) => invoiceView(r, clients)) });
});

// Invoices for a month ({ month }), a week ({ week: its first day }) or any days ({ from, to }).
// `cycle` ("weekly" / "monthly") limits it to the clients invoiced that way; a week does that
// by default (a monthly client billed for one week would have the rest of its month to chase).
router.post("/invoices/generate", allow("billing.manage"), async (req, res) => {
  const { month, week, from, to, clients, issue = false } = req.body ?? {};
  const cycle = ["weekly", "monthly"].includes(req.body?.cycle) ? req.body.cycle : req.body?.cycle === "all" ? null : week !== undefined ? "weekly" : null;
  let out;
  try {
    if (month !== undefined) {
      if (!billing.MONTH.test(String(month))) return bad(res, "month must be YYYY-MM.");
      out = await billing.generate({ month, which: clients ?? "all", cycle, issue: issue === true, actor: req.user.email });
    } else if (week !== undefined) {
      if (!deals.DAY.test(String(week))) return bad(res, "week: its first day, YYYY-MM-DD.");
      out = await billing.generatePeriod({ from: week, to: deals.addDays(week, 6), cycle, which: clients ?? "all", issue: issue === true, actor: req.user.email });
    } else {
      out = await billing.generatePeriod({ from, to, cycle, which: clients ?? "all", issue: issue === true, actor: req.user.email });
    }
  } catch (error) {
    return bad(res, error.message);
  }
  res.json({ status: true, message: `${out.created.length} invoice(s) made${issue === true ? " and issued" : " as drafts"}.`, data: { created: out.created.map((i) => invoiceView(i.toObject())), skipped: out.skipped, errors: out.errors } });
});

// Issues every draft (or the listed ones).
router.post("/invoices/issue-drafts", allow("billing.manage"), async (req, res) => {
  const filter = { status: "draft" };
  if (Array.isArray(req.body?.ids)) filter._id = { $in: req.body.ids.filter(isId) };
  const drafts = await Invoice.find(filter);
  for (const d of drafts) await billing.issue(d, req.user.email);
  res.json({ status: true, message: `${drafts.length} invoice(s) issued.`, data: { issued: drafts.length } });
});

// A one-off invoice (setup fee, a sale instalment, custom work...).
router.post("/invoices", allow("billing.manage"), async (req, res) => {
  const { client: clientId, lines, note = "" } = req.body ?? {};
  if (!isId(clientId)) return bad(res, "Choose a client.");
  const client = await Client.findById(clientId);
  if (!client) return bad(res, "Client not found.", 404);
  const clean = (Array.isArray(lines) ? lines : []).map((l) => ({ label: String(l.label ?? "").slice(0, 200), amount: billing.round2(l.amount) })).filter((l) => l.label && l.amount > 0);
  if (!clean.length) return bad(res, "Add at least one line with a label and an amount.");
  const invoice = await Invoice.create({ number: await billing.newNumber(), client: client._id, cycle: "one_off", lines: clean, total: billing.round2(clean.reduce((s, l) => s + l.amount, 0)), currency: client.plan?.currency ?? "INR", note, created_by: req.user.email });
  audit(req, "billing.invoice_create", { client: client._id, detail: { number: invoice.number, total: invoice.total } });
  res.status(201).json({ status: true, data: invoiceView(invoice.toObject()) });
});

const loadInvoice = async (req, res, next) => {
  if (!isId(req.params.id)) return bad(res, "Invoice not found.", 404);
  req.invoice = await Invoice.findById(req.params.id);
  if (!req.invoice) return bad(res, "Invoice not found.", 404);
  next();
};

// One invoice with what its printed copy needs: the client and our own details.
router.get("/invoices/:id", allow("billing.read"), loadInvoice, async (req, res) => {
  const [client, settings, payments] = await Promise.all([Client.findById(req.invoice.client).select("name code product model contact domains sites plan contract").lean(), deals.billingSettings(), Payment.find({ invoice: req.invoice._id }).sort({ received_at: 1 }).lean()]);
  res.json({ status: true, data: { invoice: invoiceView(req.invoice.toObject(), new Map([[String(client?._id), client]])), client, payments, from: { company: settings.company, payment_details: settings.payment_details, invoice_note: settings.invoice_note } } });
});

// A draft can be changed before it is issued: lines added (a credit as a negative line), removed, a note.
router.patch("/invoices/:id", allow("billing.manage"), loadInvoice, async (req, res) => {
  if (req.invoice.status !== "draft") return bad(res, "Only drafts can be changed. Void it and make another.");
  if (Array.isArray(req.body?.lines)) {
    const lines = req.body.lines.map((l) => ({ label: String(l.label ?? "").trim().slice(0, 200), amount: billing.round2(l.amount) })).filter((l) => l.label && l.amount !== 0);
    const total = billing.round2(lines.reduce((a, l) => a + l.amount, 0));
    if (!lines.length || total < 0) return bad(res, "The invoice needs lines and can't total below zero.");
    req.invoice.lines = lines;
    req.invoice.total = total;
  }
  if (req.body?.note !== undefined) req.invoice.note = String(req.body.note).slice(0, 500);
  await req.invoice.save();
  audit(req, "billing.invoice_edit", { client: req.invoice.client, detail: { number: req.invoice.number, total: req.invoice.total } });
  res.json({ status: true, message: "Draft saved.", data: invoiceView(req.invoice.toObject()) });
});

router.post("/invoices/:id/issue", allow("billing.manage"), loadInvoice, async (req, res) => {
  if (req.invoice.status !== "draft") return bad(res, "Only drafts can be issued.");
  const invoice = await billing.issue(req.invoice, req.user.email);
  res.json({ status: true, data: invoiceView(invoice.toObject()) });
});

router.post("/invoices/:id/void", allow("billing.manage"), loadInvoice, async (req, res) => {
  if (req.invoice.status === "paid" || req.invoice.paid_amount > 0) return bad(res, "This invoice has payments against it.");
  req.invoice.status = "void";
  req.invoice.note = [req.invoice.note, req.body?.reason ? `Void: ${req.body.reason}` : "Void"].filter(Boolean).join(" · ");
  await req.invoice.save();
  audit(req, "billing.void", { client: req.invoice.client, detail: { number: req.invoice.number } });
  res.json({ status: true, data: invoiceView(req.invoice.toObject()) });
});

router.get("/payments", allow("billing.read"), async (req, res) => {
  const filter = req.query.client && isId(req.query.client) ? { client: req.query.client } : {};
  const [rows, clients] = await Promise.all([Payment.find(filter).sort({ received_at: -1 }).limit(500).populate("invoice", "number").lean(), clientMap()]);
  res.json({ status: true, data: rows.map((p) => ({ ...p, id: String(p._id), client_name: clients.get(String(p.client))?.name ?? "", invoice_number: p.invoice?.number ?? null })) });
});

router.post("/payments", allow("billing.manage"), async (req, res) => {
  const { client: clientId, invoice: invoiceId, amount, method = "bank", reference = "", received_at, note = "" } = req.body ?? {};
  if (!isId(clientId)) return bad(res, "Choose a client.");
  if (!(Number(amount) > 0)) return bad(res, "Enter the amount received.");
  const client = await Client.findById(clientId);
  if (!client) return bad(res, "Client not found.", 404);
  let invoice = null;
  if (invoiceId) {
    invoice = isId(invoiceId) ? await Invoice.findOne({ _id: invoiceId, client: client._id }) : null;
    if (!invoice) return bad(res, "That invoice is not this client's.");
    if (invoice.status !== "issued") return bad(res, "Payments go against issued invoices.");
  }
  const out = await billing.recordPayment({ client, invoice, amount: Number(amount), method, reference: String(reference).slice(0, 120), received_at: received_at ? new Date(received_at) : undefined, note: String(note).slice(0, 300), actor: req.user.email });
  res.status(201).json({ status: true, message: out.reopened === "active" ? "Payment recorded and the panel reopened." : out.reopened ?? "Payment recorded.", data: out.payment });
});

// What the overdue rule would do now (and running it at once).
router.get("/billing/enforce", allow("billing.read"), async (req, res) => res.json({ status: true, data: await billing.enforce({ dryRun: true }) }));
router.post("/billing/enforce", allow("billing.manage", "state.change"), async (req, res) => res.json({ status: true, data: await billing.enforce({ actor: `${req.user.email} (overdue rule)` }) }));

module.exports = router;
