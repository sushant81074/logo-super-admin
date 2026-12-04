const express = require("express");

const { allow, audit } = require("../auth");
const svc = require("../clients.service");
const { Client } = require("../models");
const panel = require("../panel");

// Actions on many clients at once: the switch, game switches, and any admin
// call. Each client answers on its own; one failure never stops the rest.
const router = express.Router();

const bad = (res, message) => res.status(400).json({ status: false, message });

// An admin tool of a panel: /api/v1/admin/... or /api/v1/<game>/admin/...
const ADMIN_PATH = /^\/api\/v1\/(admin|[\w-]+\/admin)(\/|$|\?)/;

const outcome = (clients, results) =>
  clients.map((c, i) => ({ id: String(c._id), code: c.code, name: c.name, ok: Boolean(results[i]?.ok), error: results[i]?.error ?? null, data: results[i]?.state ?? results[i]?.data ?? null }));

const summary = (rows) => ({ done: rows.filter((r) => r.ok).length, failed: rows.filter((r) => !r.ok).length });

router.post("/bulk/state", allow("state.change", "bulk.run"), async (req, res) => {
  const { clients: which, level, reason = "", message = "" } = req.body ?? {};
  if (!svc.LEVELS.includes(level)) return bad(res, `level must be one of: ${svc.LEVELS.join(", ")}`);
  if (level !== "active" && !String(reason).trim()) return bad(res, "Give a reason.");
  const clients = await svc.pick(which);
  if (!clients.length) return bad(res, "No clients chosen.");
  const results = await panel.forEachClient(clients, (c) => svc.setLevel(c, { level, reason, message, actor: req.user.email, auditIp: req.ip, source: "bulk" }));
  await Client.updateMany({ _id: { $in: clients.filter((c, i) => results[i]?.ok).map((c) => c._id) } }, { $set: { billing_lock: null } });
  const rows = outcome(clients, results);
  res.json({ status: true, data: { ...summary(rows), results: rows } });
});

router.post("/bulk/call", allow("panel.operate", "bulk.run"), async (req, res) => {
  const { clients: which, method = "POST", path, body } = req.body ?? {};
  const verb = String(method).toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(verb)) return bad(res, "Unknown method.");
  if (!ADMIN_PATH.test(String(path ?? ""))) return bad(res, "path must be one of the panel's admin tools (/api/v1/admin/... or /api/v1/<game>/admin/...).");
  const clients = await svc.pick(which);
  if (!clients.length) return bad(res, "No clients chosen.");
  // The games and matka panels have different admin tools: one product per call.
  if (new Set(clients.map((c) => c.product ?? "games")).size > 1) return bad(res, "Choose clients of one product (games or matka): their admin tools differ.");
  const results = await panel.forEachClient(clients, (c) => panel.call(c, { method: verb, path, body: verb === "GET" ? undefined : body ?? {}, actor: req.user.email }));
  const rows = outcome(clients, results);
  if (verb !== "GET") audit(req, "bulk.call", { detail: { method: verb, path, clients: rows.map((r) => r.code), ...summary(rows) } });
  res.json({ status: true, data: { ...summary(rows), results: rows } });
});

// Every game's switch on every client: { games: [...], clients: [{ id, name, switches: { key: on } }] }.
router.get("/bulk/game-switches", allow("panel.read"), async (req, res) => {
  // Game switches are a games-panel tool; matka panels switch markets in their own admin.
  const clients = (await svc.pick(req.query.clients ? String(req.query.clients).split(",") : "all")).filter((c) => (c.product ?? "games") === "games");
  const results = await panel.forEachClient(clients, (c) => panel.call(c, { path: "/api/v1/game-switch/admin", actor: req.user.email }));
  const games = new Map();
  const rows = clients.map((c, i) => {
    const r = results[i];
    const switches = {};
    if (r.ok) {
      for (const g of r.data.data) {
        if (!games.has(g.key)) games.set(g.key, { key: g.key, name: g.name, group: g.group });
        switches[g.key] = g.on;
      }
    }
    return { id: String(c._id), code: c.code, name: c.name, ok: r.ok, error: r.error ?? null, switches };
  });
  res.json({ status: true, data: { games: [...games.values()], clients: rows } });
});

router.put("/bulk/game-switch", allow("panel.operate", "bulk.run"), async (req, res) => {
  const { clients: which, game, on, reason = "" } = req.body ?? {};
  if (!/^[\w-]+$/.test(String(game ?? "")) || typeof on !== "boolean") return bad(res, "Send game and on (true or false).");
  const clients = (await svc.pick(which)).filter((c) => (c.product ?? "games") === "games");
  if (!clients.length) return bad(res, "No clients chosen.");
  const results = await panel.forEachClient(clients, (c) => panel.call(c, { method: "PUT", path: `/api/v1/game-switch/admin/${game}`, body: { on, reason }, actor: req.user.email }));
  const rows = outcome(clients, results);
  audit(req, "bulk.game_switch", { detail: { game, on, reason, clients: rows.map((r) => r.code), ...summary(rows) } });
  res.json({ status: true, data: { ...summary(rows), results: rows } });
});

module.exports = { router, ADMIN_PATH };
