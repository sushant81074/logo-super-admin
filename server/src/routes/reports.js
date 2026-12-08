const express = require("express");

const { allow } = require("../auth");
const svc = require("../clients.service");
const { Audit } = require("../models");
const panel = require("../panel");
const deals = require("../deals");

const router = express.Router();
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Numbers added up across clients.
const SUMMED = ["stakes", "wins", "refunds", "voids", "bonuses", "turnover", "ggr", "ngr", "deposits", "deposit_count", "withdrawals", "withdrawal_count", "credits_by_admin", "debits_by_admin", "net_deposits"];

const add = (into, from, keys) => {
  for (const key of keys) into[key] = round2((into[key] ?? 0) + (Number(from?.[key]) || 0));
  return into;
};

// One report per range for a minute (the dashboard asks often; panels add up big ledgers).
const cache = new Map();
const CACHE_MS = 60 * 1000;

/**
 * Every client's business over from..to, side by side and added up: totals,
 * a row per client (with our share where the client is white label), the
 * days, and the games across all panels. Panels that don't answer are listed.
 */
router.get("/reports/overview", allow("reports.read"), async (req, res) => {
  const { from, to } = req.query;
  if (!DAY.test(String(from)) || !DAY.test(String(to)) || from > to) return res.status(400).json({ status: false, message: "from and to must be days (YYYY-MM-DD), from not after to." });
  const which = req.query.clients ? String(req.query.clients).split(",") : "all";
  const key = `${from}|${to}|${which}|${deals.changes()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS && req.query.fresh !== "1") return res.json({ status: true, data: { ...hit.data, cached_at: hit.at } });

  const clients = await svc.pick(which);
  const termsMap = await deals.termsByClient(clients);
  const results = await panel.forEachClient(clients, (c) => panel.call(c, { path: `/api/v1/platform/report?from=${from}&to=${to}`, actor: req.user.email, timeoutMs: 30000 }));

  const totals = {};
  const players = { total: 0, new: 0, active: 0, depositors: 0 };
  const balances = { main: 0, bonus: 0 };
  const pending = { deposits: 0, withdrawals: 0 };
  const days = new Map();
  const games = new Map();
  const rows = [];
  const errors = [];
  let share = 0;
  clients.forEach((client, i) => {
    const r = results[i];
    if (!r?.ok) {
      errors.push({ id: String(client._id), code: client.code, name: client.name, error: r?.error ?? "No answer." });
      rows.push({ id: String(client._id), code: client.code, name: client.name, model: client.model, product: client.product ?? "games", level: client.status?.level ?? "unknown", ok: false, error: r?.error });
      return;
    }
    const rep = r.data.data;
    add(totals, rep.totals, SUMMED);
    add(players, rep.players, Object.keys(players));
    add(balances, rep.balances, ["main", "bonus"]);
    pending.deposits = round2(pending.deposits + rep.pending.deposits.amount);
    pending.withdrawals = round2(pending.withdrawals + rep.pending.withdrawals.amount);
    for (const d of rep.daily) {
      const row = days.get(d.day) ?? { day: d.day };
      add(row, d, ["turnover", "ggr", "ngr", "deposits", "withdrawals", "new_players"]);
      row[`ggr:${client.code}`] = round2((row[`ggr:${client.code}`] ?? 0) + d.ggr);
      days.set(d.day, row);
    }
    for (const g of rep.games) {
      const row = games.get(g.game) ?? { game: g.game, name: g.name, clients: 0 };
      add(row, g, ["turnover", "wins", "ggr", "bets"]);
      row.clients += 1;
      games.set(g.game, row);
    }
    // Our share, day by day with the deal in force that day (never below 0 for a deal's stretch).
    const terms = termsMap.get(String(client._id));
    const stretches = new Map();
    for (const d of rep.daily) {
      const t = deals.termOn(terms, d.day);
      if (!t || !(t.our_share > 0)) continue;
      const row = stretches.get(t.effective_from) ?? { t, sum: 0 };
      row.sum += Number(d[t.basis]) || 0;
      stretches.set(t.effective_from, row);
    }
    const ours = round2([...stretches.values()].reduce((a, { t, sum }) => a + (Math.max(0, sum) * t.our_share) / 100, 0));
    const dealNow = deals.termOn(terms, to) ?? terms[0];
    const basis = dealNow?.basis ?? "ggr";
    share = round2(share + ours);
    rows.push({
      id: String(client._id),
      code: client.code,
      name: client.name,
      model: client.model, product: client.product ?? "games",
      level: client.status?.level ?? "unknown",
      ok: true,
      totals: rep.totals,
      players: rep.players,
      balances: rep.balances,
      share: { percent: dealNow?.our_share ?? 0, their_percent: round2(100 - (dealNow?.our_share ?? 0)), basis, amount: ours },
    });
  });
  const data = {
    from,
    to,
    clients: rows,
    errors,
    totals: { ...totals, our_share: share },
    players,
    balances,
    pending,
    daily: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    games: [...games.values()].sort((a, b) => b.turnover - a.turnover),
  };
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  res.json({ status: true, data });
});

router.get("/audit", allow("audit.read"), async (req, res) => {
  const filter = {};
  if (req.query.client && /^[a-f0-9]{24}$/.test(req.query.client)) filter.client = req.query.client;
  if (req.query.action) filter.action = new RegExp(`^${String(req.query.action).replace(/[^\w.]/g, "")}`);
  const rows = await Audit.find(filter).sort({ createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 200, 1000)).populate("client", "name code").lean();
  res.json({ status: true, data: rows.map((r) => ({ id: String(r._id), at: r.createdAt, actor: r.actor, action: r.action, client: r.client ? { id: String(r.client._id), name: r.client.name, code: r.client.code } : null, detail: r.detail, ip: r.ip })) });
});

module.exports = router;
