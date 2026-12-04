const express = require("express");

const { allow, audit } = require("../auth");
const alerts = require("../alerts");
const { Alert } = require("../models");

const router = express.Router();

const view = (a) => ({
  id: String(a._id),
  client: a.client ? { id: String(a.client._id ?? a.client), name: a.client.name ?? "", code: a.client.code ?? "" } : null,
  kind: a.kind,
  severity: a.severity,
  title: a.title,
  detail: a.detail,
  open: a.open,
  opened_at: a.opened_at,
  last_seen_at: a.last_seen_at,
  resolved_at: a.resolved_at,
  acked_by: a.acked_by || null,
  acked_at: a.acked_at,
});

// Open alerts first (critical, then newest), then the latest closed ones.
router.get("/alerts", allow("clients.read"), async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const [open, closed] = await Promise.all([
    Alert.find({ open: true }).populate("client", "name code").sort({ severity: 1, opened_at: -1 }).lean(),
    Alert.find({ open: false }).populate("client", "name code").sort({ resolved_at: -1 }).limit(limit).lean(),
  ]);
  res.json({ status: true, data: { open: open.map(view), closed: closed.map(view), channels: alerts.channels() } });
});

// Seen: stops the repeats (it still clears by itself).
router.post("/alerts/:id/ack", allow("clients.read"), async (req, res) => {
  if (!/^[a-f0-9]{24}$/.test(req.params.id)) return res.status(404).json({ status: false, message: "Unknown alert." });
  const alert = await Alert.findOneAndUpdate({ _id: req.params.id, open: true, acked_at: null }, { $set: { acked_by: req.user.email, acked_at: new Date() } }, { new: true });
  if (!alert) return res.status(404).json({ status: false, message: "That alert is closed or already acknowledged." });
  audit(req, "alert.ack", { client: alert.client, detail: { kind: alert.kind, title: alert.title } });
  res.json({ status: true, message: "Acknowledged.", data: view(alert) });
});

// Check every panel now instead of waiting for the next round.
router.post("/alerts/check", allow("clients.read"), async (req, res) => {
  const counts = await alerts.evaluate();
  res.json({ status: true, message: counts.skipped ? "A check is already running." : `Checked: ${counts.opened} new, ${counts.resolved} cleared.`, data: counts });
});

// A test message to every channel set up.
router.post("/alerts/test", allow("clients.manage"), async (req, res) => {
  if (!alerts.channels().length) return res.status(400).json({ status: false, message: "No Telegram or email is set up (ALERT_* in the server's .env)." });
  const results = await alerts.send({ subject: "Test alert from the control panel", text: `Sent by ${req.user.email}. If you can read this, alerts reach you here.` });
  audit(req, "alert.test", { detail: results });
  const failed = Object.entries(results).filter(([, v]) => v !== "sent");
  res.status(failed.length ? 502 : 200).json({ status: !failed.length, message: failed.length ? failed.map(([k, v]) => `${k}: ${v}`).join("; ") : `Sent via ${Object.keys(results).join(" and ")}.`, data: results });
});

module.exports = router;
