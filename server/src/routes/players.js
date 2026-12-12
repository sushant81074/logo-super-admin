const express = require("express");

const { allow, audit, can } = require("../auth");
const { Client, GlobalBan, Player, SITE_KEY } = require("../models");
const panel = require("../panel");
const players = require("../players");

// Every client's players, from the provider's own copy (players.js), and what
// can be done to them: ban / unban on their panel, global bans on every panel.

const router = express.Router();
const ID = /^[a-f0-9]{24}$/;
const escape = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const clientRef = (c) => (c ? { id: String(c._id ?? c), name: c.name ?? "", code: c.code ?? "", product: c.product ?? "games", archived: Boolean(c.archived), level: c.status?.level ?? "unknown", sites: c.sites ?? [] } : null);

// Roles that can't act on players (finance, viewer) see contact details
// masked, and no KYC or panel extras.
const maskMobile = (m) => (m ? `••••••${String(m).slice(-4)}` : m);
const maskEmail = (e) => {
  if (!e) return e;
  const [user, domain = ""] = String(e).split("@");
  return `${user.slice(0, 1)}•••@${domain}`;
};
const maskValue = (kind, value) => (kind === "email" ? maskEmail(value) : maskMobile(value));

const view = (p, { full = false, kyc = full } = {}) => ({
  id: String(p._id),
  client: clientRef(p.client),
  panel_id: p.panel_id,
  name: p.name,
  mobile: full ? p.mobile : maskMobile(p.mobile),
  dial_code: p.dial_code,
  email: full ? p.email : maskEmail(p.email),
  masked: !full,
  username: p.username,
  referral_code: p.referral_code,
  referred_by: p.referred_by,
  site: p.site ?? null,
  balance: p.balance,
  bonus_balance: p.bonus_balance,
  status: p.status,
  ban: p.ban,
  verified: p.verified,
  // KYC numbers only for those who can act on players.
  kyc: p.kyc ? (kyc ? p.kyc : { on_file: true }) : null,
  extra: full ? p.extra : null,
  joined_at: p.joined_at,
  changed_at: p.changed_at,
  last_login_at: p.last_login_at,
  synced_at: p.synced_at,
});

/** The search box: a phone number (or part), an email, a name, a referral code or a panel id. */
const searchFilter = (q) => {
  const text = String(q ?? "").trim();
  if (!text) return {};
  const digits = text.replace(/\D/g, "");
  if (digits.length >= 4 && digits.length === text.replace(/[\s+()-]/g, "").length) return { mobile: { $regex: escape(digits.length > 10 ? digits.slice(-10) : digits) } };
  if (text.includes("@")) return { email: { $regex: escape(text.toLowerCase()) } };
  const like = { $regex: escape(text), $options: "i" };
  return { $or: [{ name: like }, { referral_code: text.toUpperCase() }, { referral_code: text }, { panel_id: text }, { username: like }] };
};

/** Whether this operator sees players' contact details in full. */
const fullFor = (req) => can(req.user, "panel.operate");

const listFilter = (query) => {
  const filter = searchFilter(query.q);
  if (ID.test(String(query.client ?? ""))) filter.client = query.client;
  if (["active", "banned", "disabled", "deleted"].includes(query.status)) filter.status = query.status;
  // A multi-panel client's site (its key), or "none" for players with no site.
  if (query.site === "none") filter.site = null;
  else if (SITE_KEY.test(String(query.site ?? ""))) filter.site = query.site;
  return filter;
};

router.get("/players", allow("panel.read"), async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const filter = listFilter(req.query);
  const [rows, total] = await Promise.all([
    Player.find(filter).populate("client", "name code product archived status.level sites").sort({ joined_at: -1, _id: -1 }).skip((page - 1) * limit).limit(limit + 1).lean(),
    Object.keys(filter).length ? Player.countDocuments(filter) : Player.estimatedDocumentCount(),
  ]);
  res.json({ status: true, data: { players: rows.slice(0, limit).map((p) => view(p, { full: fullFor(req) })), page, has_next: rows.length > limit, total } });
});

// Per client: how many players, by status, and how fresh the copy is.
router.get("/players/summary", allow("panel.read"), async (req, res) => {
  const [counts, clients, dupes, bans] = await Promise.all([
    Player.aggregate([{ $group: { _id: { client: "$client", status: "$status" }, n: { $sum: 1 }, balance: { $sum: "$balance" } } }]),
    Client.find({}).select("name code product archived status.level sites player_sync").sort({ name: 1 }).lean(),
    Player.aggregate([{ $match: { mobile: { $ne: null } } }, { $group: { _id: "$mobile", clients: { $addToSet: "$client" } } }, { $match: { "clients.1": { $exists: true } } }, { $count: "n" }]),
    GlobalBan.countDocuments(),
  ]);
  const per = clients.map((c) => {
    const mine = counts.filter((r) => String(r._id.client) === String(c._id));
    const by = Object.fromEntries(mine.map((r) => [r._id.status, r.n]));
    return {
      client: clientRef(c),
      players: mine.reduce((n, r) => n + r.n, 0),
      by_status: by,
      balance: Math.round(mine.reduce((n, r) => n + r.balance, 0) * 100) / 100,
      synced_at: c.player_sync?.ok_at ?? null,
      sync_error: c.player_sync?.error || null,
      blocklist_error: c.player_sync?.blocklist_error || null,
    };
  });
  res.json({ status: true, data: { clients: per, players: per.reduce((n, c) => n + c.players, 0), shared_numbers: dupes[0]?.n ?? 0, global_bans: bans } });
});

// The same phone number (or email) with accounts on more than one client.
router.get("/players/duplicates", allow("panel.read"), async (req, res) => {
  const kind = req.query.kind === "email" ? "email" : "mobile";
  const groups = await Player.aggregate([
    { $match: { [kind]: { $ne: null } } },
    { $group: { _id: `$${kind}`, clients: { $addToSet: "$client" }, ids: { $push: "$_id" } } },
    { $match: { "clients.1": { $exists: true } } },
    { $sort: { _id: 1 } },
    { $limit: 300 },
  ]);
  const rows = await Player.find({ _id: { $in: groups.flatMap((g) => g.ids) } }).populate("client", "name code product archived status.level sites").lean();
  const banned = new Set((await GlobalBan.find({ kind, value: { $in: groups.map((g) => g._id) } }).lean()).map((b) => b.value));
  res.json({
    status: true,
    data: {
      kind,
      groups: groups.map((g) => ({
        value: fullFor(req) ? g._id : maskValue(kind, g._id),
        clients: g.clients.length,
        globally_banned: banned.has(g._id),
        players: rows.filter((p) => p[kind] === g._id).map((p) => view(p, { full: fullFor(req) })),
      })),
    },
  });
});

// Everything we hold, as a spreadsheet (owners and admins).
router.get("/players/export.csv", allow("clients.manage"), async (req, res) => {
  const filter = listFilter(req.query);
  const cell = (v) => {
    const text = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
    // Keep spreadsheets from running formulas.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="players-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.write("client,client_code,site,panel_id,name,dial_code,mobile,email,status,ban_reason,balance,bonus_balance,verified,referral_code,referred_by,joined_at,changed_at,synced_at\n");
  const cursor = Player.find(filter).populate("client", "name code").sort({ client: 1, joined_at: 1 }).lean().cursor();
  for await (const p of cursor) {
    res.write(
      [p.client?.name, p.client?.code, p.site, p.panel_id, p.name, p.dial_code, p.mobile, p.email, p.status, p.ban?.reason, p.balance, p.bonus_balance, p.verified, p.referral_code, p.referred_by, p.joined_at, p.changed_at, p.synced_at].map(cell).join(",") + "\n",
    );
  }
  audit(req, "players.export", { detail: { filter: req.query } });
  res.end();
});

router.get("/players/:id", allow("panel.read"), async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(404).json({ status: false, message: "Unknown player." });
  const p = await Player.findById(req.params.id).populate("client", "name code product archived status.level sites").lean();
  if (!p) return res.status(404).json({ status: false, message: "Unknown player." });
  const or = [p.mobile && { mobile: p.mobile }, p.email && { email: p.email }].filter(Boolean);
  const [others, bans] = await Promise.all([
    or.length ? Player.find({ _id: { $ne: p._id }, $or: or }).populate("client", "name code product archived status.level sites").limit(50).lean() : [],
    or.length ? GlobalBan.find({ $or: [p.mobile && { kind: "mobile", value: p.mobile }, p.email && { kind: "email", value: p.email }].filter(Boolean) }).lean() : [],
  ]);
  res.json({ status: true, data: { player: view(p, { full: fullFor(req) }), others: others.map((o) => view(o, { full: fullFor(req) })), global_bans: bans.map((b) => banView(b, fullFor(req))) } });
});

/** Acts on the player's own panel, then keeps the panel's answer as the new copy. */
const onPanel = (action) => async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(404).json({ status: false, message: "Unknown player." });
  const p = await Player.findById(req.params.id);
  if (!p) return res.status(404).json({ status: false, message: "Unknown player." });
  const client = await Client.findById(p.client);
  if (!client) return res.status(404).json({ status: false, message: "That player's client is gone." });
  const body = action === "ban" ? { reason: String(req.body?.reason ?? ""), hours: req.body?.hours ?? null } : {};
  const r = await panel.call(client, { method: "POST", path: `/api/v1/platform/players/${encodeURIComponent(p.panel_id)}/${action}`, body, actor: req.user.email });
  audit(req, `player.${action}`, { client: client._id, detail: { player: p.panel_id, name: p.name, mobile: p.mobile, ok: r.ok, ...(action === "ban" ? { reason: body.reason, hours: body.hours } : {}), error: r.ok ? undefined : r.error } });
  if (!r.ok) return res.status(panel.relayStatus(r.status)).json({ status: false, code: r.data?.code, message: r.error });
  await players.keep(client, r.data.data?.player);
  const fresh = await Player.findById(p._id).populate("client", "name code product archived status.level sites").lean();
  res.json({ status: true, message: action === "ban" ? "Banned on the client's panel." : "Ban lifted.", data: view(fresh, { full: true }) });
};
router.post("/players/:id/ban", allow("panel.operate"), onPanel("ban"));
router.post("/players/:id/unban", allow("panel.operate"), onPanel("unban"));

// Read the panels again now (one client, or all; `full` re-reads everything).
router.post("/players/sync", allow("panel.operate"), async (req, res) => {
  const { client: clientId, full = false } = req.body ?? {};
  const clients = ID.test(String(clientId ?? "")) ? await Client.find({ _id: clientId }) : await Client.find({ archived: false });
  if (!clients.length) return res.status(404).json({ status: false, message: "Unknown client." });
  const results = await panel.forEachClient(clients, (c) => players.syncClient(c, { full: Boolean(full), actor: req.user.email }), 4);
  audit(req, "players.sync", { client: clients.length === 1 ? clients[0]._id : null, detail: { full: Boolean(full), read: results.reduce((n, r) => n + (r?.read ?? 0), 0) } });
  res.json({
    status: true,
    message: "Read.",
    data: { results: clients.map((c, i) => ({ client: clientRef(c), ok: results[i]?.ok ?? false, read: results[i]?.read ?? 0, done: results[i]?.done ?? false, error: results[i]?.error ?? null })) },
  });
});

// ---- Global bans: phones and emails no client's panel may serve ----

function banView(b, full = true) {
  return { id: String(b._id), kind: b.kind, value: full ? b.value : maskValue(b.kind, b.value), reason: b.reason, by: b.by, at: b.createdAt };
}

router.get("/bans", allow("panel.read"), async (req, res) => {
  const rows = await GlobalBan.find().sort({ createdAt: -1 }).lean();
  const counts = await Player.aggregate([
    { $match: { $or: [{ mobile: { $in: rows.filter((r) => r.kind === "mobile").map((r) => r.value) } }, { email: { $in: rows.filter((r) => r.kind === "email").map((r) => r.value) } }] } },
    { $project: { keys: [{ $concat: ["mobile:", { $ifNull: ["$mobile", ""] }] }, { $concat: ["email:", { $ifNull: ["$email", ""] }] }] } },
    { $unwind: "$keys" },
    { $group: { _id: "$keys", n: { $sum: 1 } } },
  ]);
  const accounts = Object.fromEntries(counts.map((c) => [c._id, c.n]));
  res.json({ status: true, data: { bans: rows.map((b) => ({ ...banView(b, fullFor(req)), accounts: accounts[`${b.kind}:${b.value}`] ?? 0 })) } });
});

router.post("/bans", allow("clients.manage"), async (req, res) => {
  const kind = req.body?.kind;
  const value = players.normal(kind, req.body?.value);
  const reason = String(req.body?.reason ?? "").trim().slice(0, 300);
  if (!value) return res.status(400).json({ status: false, message: kind === "email" ? "That isn't an email address." : "Give a phone number (10 digits or more) or an email." });
  if (reason.length < 3) return res.status(400).json({ status: false, message: "Give a reason (at least 3 characters)." });
  const exists = await GlobalBan.findOne({ kind, value });
  if (exists) return res.status(409).json({ status: false, message: "That is already banned everywhere." });
  const ban = await GlobalBan.create({ kind, value, reason, by: req.user.email });
  const results = await players.pushBlocklistToAll(req.user.email);
  audit(req, "ban.add", { detail: { kind, value, reason, panels: results.length, failed: results.filter((r) => !r.ok).length } });
  // Bring the copies of the players it hit up to date.
  syncHit(results);
  res.status(201).json({ status: true, message: summary(results), data: { ban: banView(ban), results } });
});

router.delete("/bans/:id", allow("clients.manage"), async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(404).json({ status: false, message: "Unknown ban." });
  const ban = await GlobalBan.findByIdAndDelete(req.params.id);
  if (!ban) return res.status(404).json({ status: false, message: "Unknown ban." });
  const results = await players.pushBlocklistToAll(req.user.email);
  audit(req, "ban.remove", { detail: { kind: ban.kind, value: ban.value, panels: results.length, failed: results.filter((r) => !r.ok).length } });
  syncHit(results);
  res.json({ status: true, message: summary(results), data: { results } });
});

const summary = (results) => {
  const failed = results.filter((r) => !r.ok);
  return failed.length ? `Sent to ${results.length - failed.length} of ${results.length} panels; the rest get it when they answer again (${failed.map((r) => r.client.name).join(", ")}).` : `Sent to all ${results.length} panels.`;
};

/** After a blocklist change: read the panels where players were banned or unbanned, in the background. */
const syncHit = (results) => {
  const ids = results.filter((r) => r.ok && (r.banned || r.unbanned)).map((r) => r.client.id);
  if (!ids.length) return;
  Client.find({ _id: { $in: ids } })
    .then((clients) => panel.forEachClient(clients, (c) => players.syncClient(c), 4))
    .catch((error) => console.error("Sync after a ban failed:", error.message));
};

module.exports = router;
