const nodemailer = require("nodemailer");

const config = require("./config");
const { Alert, Client } = require("./models");
const panel = require("./panel");
const { overdueInvoices, round2 } = require("./billing.service");

// Alerts: something about a client's panel that someone should look at.
//
//   down         the panel hasn't answered for ALERT_DOWN_MINUTES        (critical)
//   db           the panel answers but its database is down              (critical)
//   errors       many server errors in the last 15 minutes               (warning)
//   overdue      an invoice is unpaid past its due date and grace        (warning)
//   withdrawals  players' withdrawals waiting add up to a lot            (warning)
//
// Checked every few minutes from what the health sweep stored (and each panel's
// report for withdrawals). One open alert per client and kind: it is sent when
// it opens, again every ALERT_REPEAT_HOURS until someone acknowledges it, and
// once more when it clears by itself. Sent to Telegram and/or email when set
// up (ALERT_* in .env); always listed on the Alerts page.

const EVERY_MS = 3 * 60 * 1000;
const WITHDRAWALS_EVERY_MS = 15 * 60 * 1000;
const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

// ---- Where alerts go ----

let mailer = null;
const channels = () => {
  const a = config.alerts;
  const out = [];
  if (a.telegramToken && a.telegramChat) out.push("telegram");
  if (a.smtpUrl && a.emailTo.length) out.push("email");
  return out;
};

const escapeHtml = (text) => String(text).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

/** Sends one message everywhere configured. Never throws; returns what happened per channel. */
const send = async ({ subject, text }) => {
  const a = config.alerts;
  const results = {};
  if (a.telegramToken && a.telegramChat) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${a.telegramToken}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: a.telegramChat, text: `<b>${escapeHtml(subject)}</b>\n${escapeHtml(text)}`, parse_mode: "HTML", disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10000),
      });
      const body = await res.json().catch(() => ({}));
      results.telegram = body.ok ? "sent" : body.description || `HTTP ${res.status}`;
    } catch (error) {
      results.telegram = error.message;
    }
  }
  if (a.smtpUrl && a.emailTo.length) {
    try {
      mailer ??= nodemailer.createTransport(a.smtpUrl);
      await mailer.sendMail({ from: a.emailFrom || a.emailTo[0], to: a.emailTo.join(", "), subject, text });
      results.email = "sent";
    } catch (error) {
      results.email = error.message;
    }
  }
  for (const [channel, outcome] of Object.entries(results)) if (outcome !== "sent") console.error(`Alert via ${channel} failed: ${outcome}`);
  return results;
};

const MARK = { critical: "🔴", warning: "🟠", resolved: "🟢" };
const notify = (alert, clientName, phase) =>
  send({
    subject: `${phase === "resolved" ? MARK.resolved : MARK[alert.severity]} ${clientName}: ${phase === "resolved" ? `cleared: ${alert.title}` : alert.title}${phase === "repeat" ? " (still)" : ""}`,
    text: phase === "resolved" ? `Cleared after ${Math.max(1, Math.round((Date.now() - alert.opened_at) / 60000))} min.` : alert.detail,
  });

// ---- What is wrong with a client right now ----

const pendingCache = new Map();
/** Withdrawals waiting on the panel (from its report; asked at most every 15 minutes). */
const pendingWithdrawals = async (client) => {
  const cached = pendingCache.get(String(client._id));
  if (cached && Date.now() - cached.at < WITHDRAWALS_EVERY_MS) return cached.value;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(new Date());
  const r = await panel.call(client, { path: `/api/v1/platform/report?from=${today}&to=${today}`, actor: "alerts", timeoutMs: 20000 });
  const value = r.ok ? r.data.data.pending?.withdrawals ?? null : cached?.value ?? null;
  pendingCache.set(String(client._id), { at: Date.now(), value });
  return value;
};

/** The alerts that should be open for `client` now: [{ kind, severity, title, detail, data }]. */
const firing = async (client) => {
  const a = config.alerts;
  const s = client.status ?? {};
  const out = [];
  if (s.reachable === false && s.down_since && Date.now() - new Date(s.down_since).getTime() >= a.downMinutes * 60000) {
    const minutes = Math.round((Date.now() - new Date(s.down_since).getTime()) / 60000);
    out.push({ kind: "down", severity: "critical", title: "Panel not answering", detail: `No answer for ${minutes} min. Last error: ${String(s.error || "unknown").replace(/\.+$/, "")}.`, data: { since: s.down_since, error: s.error } });
  }
  if (s.reachable && s.db === false) out.push({ kind: "db", severity: "critical", title: "Database down", detail: "The panel answers but can't reach its database: players can't sign in or play.", data: {} });
  const t = s.reachable ? s.traffic_15m : null;
  if (t && t.errors >= a.errorCount && t.errors / Math.max(1, t.requests) >= a.errorRate) {
    out.push({ kind: "errors", severity: "warning", title: "Many server errors", detail: `${t.errors} of ${t.requests} requests failed with a server error in the last 15 min (${Math.round((t.errors / Math.max(1, t.requests)) * 100)}%).`, data: t });
  }
  const overdue = await overdueInvoices(client._id);
  if (overdue.length) {
    const owed = round2(overdue.reduce((sum, inv) => sum + inv.total - inv.paid_amount, 0));
    out.push({ kind: "overdue", severity: "warning", title: "Invoice overdue", detail: `${overdue.map((inv) => inv.number).join(", ")}: ${inr(owed)} unpaid past due.${client.plan?.overdue_action && client.plan.overdue_action !== "none" ? ` The plan ${client.plan.overdue_action === "suspended" ? "suspends" : "locks"} the panel automatically.` : ""}`, data: { invoices: overdue.map((inv) => inv.number), owed } });
  }
  if (s.reachable) {
    const pending = await pendingWithdrawals(client);
    if (pending && pending.amount >= a.pendingWithdrawals) {
      out.push({ kind: "withdrawals", severity: "warning", title: "Withdrawals waiting", detail: `${pending.count} withdrawal(s) waiting, ${inr(pending.amount)} in all.`, data: pending });
    }
  }
  return out;
};

// ---- Opening, repeating and clearing ----

let running = false;
/** One pass over every client. Returns { opened, resolved, repeated }. */
const evaluate = async () => {
  if (running) return { skipped: true };
  running = true;
  const counts = { opened: 0, resolved: 0, repeated: 0 };
  try {
    const clients = await Client.find({ archived: false });
    await panel.forEachClient(clients, async (client) => {
      let now;
      try {
        now = await firing(client);
      } catch (error) {
        console.error(`Alerts for ${client.code} failed:`, error.message);
        return;
      }
      const open = await Alert.find({ client: client._id, open: true });
      for (const f of now) {
        const existing = open.find((a) => a.kind === f.kind);
        if (!existing) {
          const alert = await Alert.create({ client: client._id, ...f }).catch((error) => (error.code === 11000 ? null : Promise.reject(error)));
          if (!alert) continue;
          counts.opened += 1;
          await notify(alert, client.name, "opened");
          await Alert.updateOne({ _id: alert._id }, { $set: { notified_at: new Date() } });
          continue;
        }
        const repeat = !existing.acked_at && existing.notified_at && Date.now() - existing.notified_at.getTime() >= config.alerts.repeatHours * 3600000;
        Object.assign(existing, { severity: f.severity, title: f.title, detail: f.detail, data: f.data, last_seen_at: new Date() });
        if (repeat) {
          counts.repeated += 1;
          await notify(existing, client.name, "repeat");
          existing.notified_at = new Date();
        }
        await existing.save();
      }
      for (const alert of open.filter((a) => !now.some((f) => f.kind === a.kind))) {
        alert.open = false;
        alert.resolved_at = new Date();
        await alert.save();
        counts.resolved += 1;
        if (alert.notified_at) await notify(alert, client.name, "resolved");
      }
    });
    // Alerts of clients archived since are closed quietly.
    await Alert.updateMany({ open: true, client: { $nin: clients.map((c) => c._id) } }, { $set: { open: false, resolved_at: new Date() } });
  } finally {
    running = false;
  }
  return counts;
};

let timer = null;
const startAlerts = () => {
  if (!config.alerts.enabled || timer) return;
  if (!channels().length) console.log("Alerts: no Telegram or email set up (ALERT_* in .env); they show on the Alerts page only.");
  const run = () => evaluate().catch((error) => console.error("Alerts failed:", error.message));
  timer = setInterval(run, EVERY_MS);
  timer.unref();
  // After the first health sweep.
  setTimeout(run, 20 * 1000).unref();
};

module.exports = { evaluate, startAlerts, send, channels, firing };
