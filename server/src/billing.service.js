const config = require("./config");
const { Audit, Client, Invoice, Payment, nextSeq } = require("./models");
const panel = require("./panel");
const svc = require("./clients.service");

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** First and last day of "YYYY-MM". */
const monthRange = (month) => {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
};

/** What a client owes us for a month of business (`totals` from its panel's report). */
const chargesFor = (client, totals) => {
  const plan = client.plan ?? {};
  const lines = [];
  if (client.model === "white_label" && plan.share_percent > 0) {
    const basis = plan.share_basis === "ngr" ? "ngr" : "ggr";
    const base = Math.max(0, Number(totals?.[basis]) || 0);
    lines.push({ label: `Revenue share: ${plan.share_percent}% of ${basis.toUpperCase()} (${plan.currency ?? "INR"} ${base.toFixed(2)})`, amount: round2((base * plan.share_percent) / 100) });
  }
  if (plan.monthly_fee > 0) lines.push({ label: client.model === "sold" ? "Hosting & maintenance" : "Platform fee", amount: round2(plan.monthly_fee) });
  const sum = round2(lines.reduce((s, l) => s + l.amount, 0));
  if (plan.minimum > 0 && sum < plan.minimum) lines.push({ label: `Minimum monthly charge (${plan.minimum})`, amount: round2(plan.minimum - sum) });
  return { lines, total: round2(lines.reduce((s, l) => s + l.amount, 0)) };
};

const newNumber = async () => `INV-${new Date().getUTCFullYear()}-${String(await nextSeq("invoice")).padStart(5, "0")}`;

/**
 * Makes draft invoices for `month` for the chosen clients (one per client and
 * month: a client that already has one is skipped). Each panel is asked for
 * its month; a panel that can't be reached gets no invoice (listed in errors).
 */
const generate = async ({ month, which = "all", actor }) => {
  if (!MONTH.test(String(month))) throw new Error("month must be YYYY-MM.");
  const range = monthRange(month);
  const clients = await svc.pick(which);
  const created = [];
  const skipped = [];
  const errors = [];
  await panel.forEachClient(clients, async (client) => {
    if (await Invoice.exists({ client: client._id, month, status: { $ne: "void" } })) return skipped.push({ code: client.code, reason: "Already invoiced" });
    const needsReport = client.model === "white_label" && client.plan?.share_percent > 0;
    let totals = null;
    if (needsReport) {
      const r = await panel.call(client, { path: `/api/v1/platform/report?from=${range.from}&to=${range.to}`, actor, timeoutMs: 60000 });
      if (!r.ok) return errors.push({ code: client.code, error: r.error });
      totals = r.data.data.totals;
    }
    const { lines, total } = chargesFor(client, totals);
    if (!lines.length) return skipped.push({ code: client.code, reason: "Nothing to charge on this plan" });
    const invoice = await Invoice.create({
      number: await newNumber(),
      client: client._id,
      month,
      lines,
      basis: totals ? { from: range.from, to: range.to, turnover: totals.turnover, ggr: totals.ggr, ngr: totals.ngr, deposits: totals.deposits, withdrawals: totals.withdrawals } : null,
      total,
      currency: client.plan?.currency ?? "INR",
      created_by: actor,
    });
    created.push(invoice);
  });
  await Audit.create({ actor, action: "billing.generate", detail: { month, created: created.length, skipped: skipped.length, errors: errors.length } });
  return { created, skipped, errors };
};

/** Issues a draft: the client owes it from now, due after the plan's due days. */
const issue = async (invoice, actor) => {
  const client = await Client.findById(invoice.client);
  invoice.status = "issued";
  invoice.issued_at = new Date();
  invoice.due_at = new Date(Date.now() + (client?.plan?.due_days ?? 7) * 86400000);
  await invoice.save();
  await Audit.create({ actor, action: "billing.issue", client: invoice.client, detail: { number: invoice.number, total: invoice.total } });
  return invoice;
};

/**
 * Records a payment. With an invoice, it is applied to it (paid once covered).
 * When the client was locked for an unpaid invoice and nothing is overdue any
 * more, its panel is opened again.
 */
const recordPayment = async ({ client, invoice, amount, method, reference, received_at, note, actor }) => {
  const payment = await Payment.create({ client: client._id, invoice: invoice?._id ?? null, amount: round2(amount), method, reference, received_at: received_at ?? new Date(), note, by: actor });
  if (invoice) {
    invoice.paid_amount = round2((invoice.paid_amount ?? 0) + payment.amount);
    if (invoice.paid_amount >= invoice.total - 0.005 && invoice.status === "issued") {
      invoice.status = "paid";
      invoice.paid_at = payment.received_at;
    }
    await invoice.save();
  }
  await Audit.create({ actor, action: "billing.payment", client: client._id, detail: { amount: payment.amount, invoice: invoice?.number ?? null, reference } });
  let reopened = null;
  if (client.billing_lock && !(await overdueInvoices(client._id)).length) {
    const r = await svc.setLevel(client, { level: "active", actor: `${actor} (payment received)`, source: "billing" });
    if (r.ok) await Client.updateOne({ _id: client._id }, { $set: { billing_lock: null } });
    reopened = r.ok ? "active" : `Payment saved, but the panel could not be reopened: ${r.error}`;
  }
  return { payment, invoice, reopened };
};

/** Issued invoices of a client still unpaid after their due date plus the grace days. */
const overdueInvoices = async (clientId, now = new Date()) => {
  const client = await Client.findById(clientId).lean();
  const grace = (client?.plan?.grace_days ?? 0) * 86400000;
  const open = await Invoice.find({ client: clientId, status: "issued" }).lean();
  return open.filter((inv) => inv.due_at && inv.due_at.getTime() + grace < now.getTime() && inv.paid_amount < inv.total - 0.005);
};

const SEVERITY = { active: 0, admin_locked: 1, suspended: 2 };

/**
 * The overdue rule: a client with an invoice unpaid past due + grace is put at
 * its plan's overdue action (never eased: a panel already suspended stays so).
 * `dryRun` only lists what would happen.
 */
const enforce = async ({ dryRun = false, actor = "billing" } = {}) => {
  const actions = [];
  for (const client of await Client.find({ archived: false, "plan.overdue_action": { $ne: "none" } })) {
    const overdue = await overdueInvoices(client._id);
    if (!overdue.length) continue;
    const target = client.plan.overdue_action;
    const current = client.billing_lock?.level ?? (SEVERITY[client.status?.level] !== undefined ? client.status.level : "active");
    if (SEVERITY[current] >= SEVERITY[target]) continue;
    const owed = round2(overdue.reduce((s, inv) => s + inv.total - inv.paid_amount, 0));
    const row = { code: client.code, name: client.name, level: target, invoices: overdue.map((inv) => inv.number), owed };
    if (!dryRun) {
      const message = target === "suspended" ? "This site is temporarily unavailable." : "This panel is locked: an invoice is overdue. Please contact your provider.";
      const r = await svc.setLevel(client, { level: target, reason: `Overdue: ${row.invoices.join(", ")} (${owed})`, message, actor, source: "billing" });
      row.ok = r.ok;
      row.error = r.error ?? null;
      if (r.ok) await Client.updateOne({ _id: client._id }, { $set: { billing_lock: { level: target, invoice: overdue[0]._id, at: new Date() } } });
    }
    actions.push(row);
  }
  return actions;
};

let timer = null;
const startEnforcer = () => {
  if (!config.enforceBilling || timer) return;
  const run = () => enforce().then((done) => done.length && console.log(`Billing: ${done.length} panel(s) locked for overdue invoices.`)).catch((e) => console.error("Billing enforcer failed:", e.message));
  timer = setInterval(run, 10 * 60 * 1000);
  timer.unref();
  setTimeout(run, 30 * 1000).unref();
};

module.exports = { MONTH, monthRange, chargesFor, generate, issue, recordPayment, overdueInvoices, enforce, startEnforcer, newNumber, round2 };
