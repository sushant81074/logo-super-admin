const config = require("./config");
const { Audit, BillingRun, Client, Invoice, Payment, nextSeq } = require("./models");
const panel = require("./panel");
const svc = require("./clients.service");
const deals = require("./deals");

const { round2, monthRange, label } = deals;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONEY = ["turnover", "ggr", "ngr", "bonuses", "deposits", "withdrawals"];

/** A client's figures for `from`–`to` from its panel (rupees), or `{ error }`. */
const reportFor = async (client, from, to, actor) => {
  const r = await panel.call(client, { path: `/api/v1/platform/report?from=${from}&to=${to}`, actor, timeoutMs: 60000 });
  if (!r.ok) return { error: r.error };
  const t = r.data?.data?.totals ?? {};
  return { totals: Object.fromEntries(MONEY.map((k) => [k, round2(t[k])])) };
};

/**
 * What a client owes us for `from`–`to`, worked out deal by deal: for each stretch with
 * one deal, our share of its GGR/NGR (never below 0; theirs is the rest), then the fixed
 * fees, then a top-up to the minimum. Asks the panel for its figures; when the panel
 * can't answer and a share is due, returns `{ error }` (fees alone never need it).
 */
const compute = async (client, from, to, { terms, actor = "billing" } = {}) => {
  const all = terms ?? (await deals.termsOf(client));
  const stretches = deals.segments(all, from, to).filter((s) => s.term);
  const lines = [];
  const parts = [];
  const sums = Object.fromEntries(MONEY.map((k) => [k, 0]));
  let reported = true;
  let fees = 0;
  let minimum = 0;
  for (const s of stretches) {
    const t = s.term;
    const report = await reportFor(client, s.from, s.to, actor);
    if (report.error) {
      if (t.our_share > 0) return { error: report.error };
      reported = false;
    }
    const totals = report.totals ?? null;
    if (totals) for (const k of MONEY) sums[k] = round2(sums[k] + totals[k]);
    const earned = totals ? totals[t.basis] : null;
    const base = Math.max(0, Number(earned) || 0);
    const ours = round2((base * t.our_share) / 100);
    const part = { from: s.from, to: s.to, our_share: t.our_share, their_share: round2(100 - t.our_share), basis: t.basis, earned, base, ours, theirs: round2(base - ours), turnover: totals?.turnover ?? null, ggr: totals?.ggr ?? null, ngr: totals?.ngr ?? null };
    parts.push(part);
    const when = stretches.length > 1 ? `, ${label(s.from, s.to)}` : "";
    if (t.our_share > 0) lines.push({ label: `Our share ${t.our_share}% of ${t.basis.toUpperCase()} ${client.plan?.currency ?? "INR"} ${base.toFixed(2)}${when}${earned < 0 ? ` (it was ${earned.toFixed(2)}: no share)` : ""}`, amount: ours });
    const fee = deals.proRate(t.fee, t.per, s.from, s.to);
    if (fee > 0) {
      lines.push({ label: `${client.model === "sold" ? "Hosting & maintenance" : "Platform fee"} (${t.fee}/${t.per}${deals.daysIn(s.from, s.to) % 7 && t.per === "week" ? `, ${deals.daysIn(s.from, s.to)} days` : ""})${when}`, amount: fee });
      fees += fee;
    }
    minimum += deals.proRate(t.minimum, t.per, s.from, s.to);
  }
  const sum = round2(lines.reduce((a, l) => a + l.amount, 0));
  if (minimum > 0 && sum < minimum) lines.push({ label: `Top-up to the minimum (${round2(minimum)})`, amount: round2(minimum - sum) });
  const ours = round2(parts.reduce((a, p) => a + p.ours, 0));
  const theirs = round2(parts.reduce((a, p) => a + p.theirs, 0));
  return {
    lines,
    total: round2(lines.reduce((a, l) => a + l.amount, 0)),
    shares: { from, to, reported, segments: parts, ours, theirs, fees: round2(fees), totals: reported || parts.length ? sums : null },
  };
};

const newNumber = async () => `INV-${new Date().getUTCFullYear()}-${String(await nextSeq("invoice")).padStart(5, "0")}`;

/**
 * The days of `from`–`to` this client has not been invoiced for yet: `{ from, to }`, or
 * `{ skip: number }` when they are taken. Invoices that cover the start (a week billed
 * by hand inside the month, say) move the start past them; any other overlap skips it.
 */
const unbilled = async (clientId, from, to, month) => {
  const taken = await Invoice.find({ client: clientId, status: { $ne: "void" }, $or: [{ "period.from": { $lte: to }, "period.to": { $gte: from } }, ...(month ? [{ month }] : [])] }).select("number period month").lean();
  if (!taken.length) return { from, to };
  const covered = taken.every((i) => i.period?.from && i.period.from <= from);
  const lastTo = taken.map((i) => i.period?.to).filter(Boolean).sort().at(-1);
  if (covered && lastTo && lastTo < to) return { from: deals.addDays(lastTo, 1), to };
  return { skip: taken.map((i) => i.number).join(", ") };
};

/**
 * Makes invoices for `from`–`to` for the chosen clients: one per client, cut to its
 * billing dates, never twice for the same days. `cycle` limits it to clients invoiced
 * that way (the automatic runs); `issue` issues them at once. A panel that can't be
 * reached gets no invoice (listed in errors) and is picked up by the next run.
 */
const generatePeriod = async ({ from, to, which = "all", cycle = null, kind = "manual", month = null, issue: issueNow = false, auto = false, actor }) => {
  if (!deals.DAY.test(String(from)) || !deals.DAY.test(String(to)) || from > to) throw new Error("Give a period: from and to as YYYY-MM-DD, from first.");
  if (deals.daysIn(from, to) > 92) throw new Error("A period is at most 92 days.");
  let clients = await svc.pick(which);
  if (cycle) clients = clients.filter((c) => (c.plan?.cycle ?? "weekly") === cycle);
  const terms = await deals.termsByClient(clients);
  const created = [];
  const skipped = [];
  const errors = [];
  await panel.forEachClient(clients, async (client) => {
    const stage = client.contract?.stage;
    if (auto && (stage === "paused" || stage === "ended")) return skipped.push({ code: client.code, reason: `Contract ${stage}` });
    const window = deals.billingWindow(client);
    const inWindow = { from: window.from ? deals.maxDay(from, window.from) : from, to: window.to ? deals.minDay(to, window.to) : to };
    if (inWindow.from > inWindow.to) return skipped.push({ code: client.code, reason: "Outside its billing dates" });
    const open = await unbilled(client._id, inWindow.from, inWindow.to, month);
    if (open.skip) return skipped.push({ code: client.code, reason: `Already invoiced (${open.skip})` });
    const { from: start, to: end } = open;
    const out = await compute(client, start, end, { terms: terms.get(String(client._id)), actor });
    if (out.error) return errors.push({ code: client.code, error: out.error });
    if (!out.lines.length) return skipped.push({ code: client.code, reason: "Nothing to charge for these days" });
    let invoice = await Invoice.create({
      number: await newNumber(),
      client: client._id,
      month,
      cycle: month ? "monthly" : cycle ?? (deals.daysIn(start, end) <= 7 ? "weekly" : "period"),
      period: { from: start, to: end },
      lines: out.lines,
      shares: out.shares,
      basis: out.shares.totals ? { from: start, to: end, ...out.shares.totals } : null,
      total: out.total,
      currency: client.plan?.currency ?? "INR",
      created_by: actor,
    });
    if (issueNow) invoice = await issue(invoice, actor);
    created.push(invoice);
  });
  await Audit.create({ actor, action: "billing.generate", detail: { from, to, kind, created: created.length, skipped: skipped.length, errors: errors.length } });
  await BillingRun.create({ kind, from, to, auto, issued: issueNow, created: created.length, skipped, failed: errors, by: actor });
  return { created, skipped, errors };
};

/** Invoices for a calendar month ("YYYY-MM"). */
const generate = async ({ month, which = "all", cycle = null, actor, issue: issueNow = false }) => {
  if (!MONTH.test(String(month))) throw new Error("month must be YYYY-MM.");
  const range = monthRange(month);
  return generatePeriod({ ...range, which, month, cycle, kind: "manual", issue: issueNow, actor });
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

/** Monthly invoices made before invoices kept their days: give them their month's days. */
const backfillPeriods = async () => {
  const old = await Invoice.find({ month: { $ne: null }, "period.from": null }).select("month").lean();
  for (const inv of old) if (MONTH.test(inv.month)) await Invoice.updateOne({ _id: inv._id }, { $set: { period: monthRange(inv.month), cycle: "monthly" } });
  return old.length;
};

// ---- The clock: every Monday (the settings' day) for the week before, and on the 1st for the month before ----

let clockBusy = false;
const runClock = async (now = new Date()) => {
  if (clockBusy) return [];
  clockBusy = true;
  try {
    const s = await deals.billingSettings();
    if (!s.auto_generate) return [];
    const today = deals.dayIn(now);
    if (deals.hourIn(now) < s.run_hour) return [];
    const due = [];
    if (deals.weekdayOf(today) === s.weekday) due.push({ kind: "weekly", from: deals.addDays(today, -7), to: deals.addDays(today, -1) });
    if (today.endsWith("-01")) {
      const lastMonth = deals.addDays(today, -1).slice(0, 7);
      due.push({ kind: "monthly", ...monthRange(lastMonth), month: lastMonth });
    }
    const done = [];
    for (const run of due) {
      if (await BillingRun.exists({ kind: run.kind, from: run.from, auto: true })) continue;
      const out = await generatePeriod({ ...run, cycle: run.kind, auto: true, issue: s.auto_issue, actor: `billing (${run.kind} run)` });
      done.push({ ...run, created: out.created.length, errors: out.errors.length });
    }
    return done;
  } finally {
    clockBusy = false;
  }
};

/** When the next automatic runs are due (for the billing page). */
const nextRuns = async (now = new Date()) => {
  const s = await deals.billingSettings();
  const today = deals.dayIn(now);
  let weekly = deals.addDays(today, (s.weekday - deals.weekdayOf(today) + 7) % 7);
  if (weekly === today && (deals.hourIn(now) >= s.run_hour) && (await BillingRun.exists({ kind: "weekly", from: deals.addDays(today, -7), auto: true }))) weekly = deals.addDays(today, 7);
  const firstNext = `${deals.addDays(`${today.slice(0, 7)}-01`, 32).slice(0, 7)}-01`;
  return {
    on: s.auto_generate,
    weekly: { day: weekly, hour: s.run_hour, from: deals.addDays(weekly, -7), to: deals.addDays(weekly, -1) },
    monthly: { day: firstNext, hour: s.run_hour, month: deals.addDays(firstNext, -1).slice(0, 7) },
  };
};

let clock = null;
const startClock = () => {
  if (clock) return;
  const run = () => runClock().then((done) => done.forEach((d) => console.log(`Billing: ${d.kind} run ${d.from}..${d.to}: ${d.created} invoice(s), ${d.errors} panel(s) unreachable.`))).catch((e) => console.error("Billing run failed:", e.message));
  clock = setInterval(run, 10 * 60 * 1000);
  clock.unref();
  setTimeout(run, 60 * 1000).unref();
};

module.exports = { MONTH, monthRange, backfillPeriods, compute, reportFor, generate, generatePeriod, issue, recordPayment, overdueInvoices, enforce, startEnforcer, runClock, nextRuns, startClock, newNumber, round2 };
