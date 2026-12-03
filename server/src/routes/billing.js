const express = require("express");
const mongoose = require("mongoose");

const { allow, audit } = require("../auth");
const billing = require("../billing.service");
const { Client, Invoice, Payment } = require("../models");

const router = express.Router();
const bad = (res, message, status = 400) => res.status(status).json({ status: false, message });
const isId = (v) => mongoose.isValidObjectId(v);

const invoiceView = (inv, clients) => ({ ...inv, id: String(inv._id), client_name: clients?.get(String(inv.client))?.name ?? "", client_code: clients?.get(String(inv.client))?.code ?? "", balance: billing.round2(inv.total - (inv.paid_amount ?? 0)), overdue: inv.status === "issued" && inv.due_at && new Date(inv.due_at) < new Date() });

const clientMap = async () => new Map((await Client.find().select("name code").lean()).map((c) => [String(c._id), c]));

// Per client: what is owed, overdue, paid; and the whole book.
router.get("/billing/summary", allow("billing.read"), async (req, res) => {
  const [clients, invoices, payments] = await Promise.all([
    Client.find({ archived: false }).select("name code model plan status billing_lock").lean(),
    Invoice.find({ status: { $in: ["issued", "paid"] } }).lean(),
    Payment.aggregate([{ $group: { _id: "$client", total: { $sum: "$amount" }, last: { $max: "$received_at" } } }]),
  ]);
  const paid = new Map(payments.map((p) => [String(p._id), p]));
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
      plan: c.plan,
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

router.get("/invoices", allow("billing.read"), async (req, res) => {
  const filter = {};
  if (req.query.client && isId(req.query.client)) filter.client = req.query.client;
  if (req.query.status) filter.status = String(req.query.status);
  if (req.query.month) filter.month = String(req.query.month);
  const [rows, clients] = await Promise.all([Invoice.find(filter).sort({ createdAt: -1 }).limit(500).lean(), clientMap()]);
  res.json({ status: true, data: rows.map((r) => invoiceView(r, clients)) });
});

router.post("/invoices/generate", allow("billing.manage"), async (req, res) => {
  const { month, clients } = req.body ?? {};
  if (!billing.MONTH.test(String(month))) return bad(res, "month must be YYYY-MM.");
  const out = await billing.generate({ month, which: clients ?? "all", actor: req.user.email });
  res.json({ status: true, message: `${out.created.length} draft invoice(s) made.`, data: { created: out.created.map((i) => invoiceView(i.toObject())), skipped: out.skipped, errors: out.errors } });
});

// A one-off invoice (setup fee, a sale instalment, custom work...).
router.post("/invoices", allow("billing.manage"), async (req, res) => {
  const { client: clientId, lines, note = "" } = req.body ?? {};
  if (!isId(clientId)) return bad(res, "Choose a client.");
  const client = await Client.findById(clientId);
  if (!client) return bad(res, "Client not found.", 404);
  const clean = (Array.isArray(lines) ? lines : []).map((l) => ({ label: String(l.label ?? "").slice(0, 200), amount: billing.round2(l.amount) })).filter((l) => l.label && l.amount > 0);
  if (!clean.length) return bad(res, "Add at least one line with a label and an amount.");
  const invoice = await Invoice.create({ number: await billing.newNumber(), client: client._id, lines: clean, total: billing.round2(clean.reduce((s, l) => s + l.amount, 0)), currency: client.plan?.currency ?? "INR", note, created_by: req.user.email });
  audit(req, "billing.invoice_create", { client: client._id, detail: { number: invoice.number, total: invoice.total } });
  res.status(201).json({ status: true, data: invoiceView(invoice.toObject()) });
});

const loadInvoice = async (req, res, next) => {
  if (!isId(req.params.id)) return bad(res, "Invoice not found.", 404);
  req.invoice = await Invoice.findById(req.params.id);
  if (!req.invoice) return bad(res, "Invoice not found.", 404);
  next();
};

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
