const crypto = require("crypto");

const { Client, GlobalBan, Player, SITE_KEY } = require("./models");
const panel = require("./panel");

// The provider's own copy of every client's players.
//
// Each panel stays where its players sign in and play; this keeps a copy of
// every one (contact, status, balances, KYC) read from the panel's signed
// player feed (/api/v1/platform/players, oldest change first, resumed from a
// cursor). The copy is never deleted: a panel that is locked, suspended,
// archived or gone still has its players here, as last read.
//
// Global bans are phones and emails no panel may serve. They go to every panel
// as its blocklist: the panel bans whoever matches and refuses them at sign-up
// and sign-in. A panel that missed a change (down, new) gets it on its next sync.

const EVERY_MS = 5 * 60 * 1000;
const PAGE = 1000;
// Per client per run; a big panel catches up over a few runs.
const MAX_PAGES = 50;
// Each run starts this far before where the last one stopped: a change stamped
// just before its write commits could otherwise land behind the cursor. Re-read
// players are just written again.
const REWIND_MS = 2 * 60 * 1000;

const normalMobile = (value) => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value);
  if (text.length > 32) return null;
  const digits = text.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
};
// The pattern is only run on short strings (it is slow on long ones).
const normalEmail = (value) => {
  if (typeof value !== "string" || value.length > 274) return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};
const normal = (kind, value) => (kind === "mobile" ? normalMobile(value) : kind === "email" ? normalEmail(value) : null);

const date = (value) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** The copy of one player from the panel's feed. */
const fromFeed = (client, p) => ({
  client: client._id,
  product: client.product,
  panel_id: String(p.id),
  name: p.name ?? null,
  mobile: normalMobile(p.mobile) ?? (p.mobile || null),
  dial_code: p.dial_code ?? null,
  email: p.email ? String(p.email).trim().toLowerCase() : null,
  username: p.username ?? null,
  referral_code: p.referral_code ?? null,
  referred_by: p.referred_by ?? null,
  // The site they joined on, from a multi-panel client's panel (older panels don't send it).
  site: typeof p.site === "string" && SITE_KEY.test(p.site) ? p.site : null,
  balance: Number(p.balance) || 0,
  bonus_balance: Number(p.bonus_balance) || 0,
  status: ["active", "banned", "disabled", "deleted"].includes(p.status) ? p.status : "active",
  ban: p.ban ?? null,
  verified: Boolean(p.verified),
  kyc: p.kyc ?? null,
  extra: p.extra ?? null,
  joined_at: date(p.created_at),
  changed_at: date(p.updated_at),
  last_login_at: date(p.last_login_at),
  synced_at: new Date(),
});

const save = async (client, players) => {
  if (!players.length) return;
  await Player.bulkWrite(players.map((p) => ({ updateOne: { filter: { client: client._id, panel_id: String(p.id) }, update: { $set: fromFeed(client, p) }, upsert: true } })), { ordered: false });
};

/** Keeps one player's copy from a panel reply (after a ban, say). */
const keep = (client, player) => (player ? save(client, [player]) : null);

// ---- The blocklist every panel gets ----

const blocklist = async () => {
  const rows = await GlobalBan.find().sort({ kind: 1, value: 1 }).lean();
  const entries = rows.map((r) => ({ kind: r.kind, value: r.value, reason: r.reason || null }));
  return { entries, hash: crypto.createHash("sha256").update(JSON.stringify(entries)).digest("hex").slice(0, 32) };
};

// One push at a time per panel, each sending the list as it is when it starts
// (two bans added close together never leave a panel with the older list).
const pushing = new Map();

const sendBlocklist = async (id, { force, actor }) => {
  const client = await Client.findById(id);
  if (!client) return { ok: false, error: "Unknown client." };
  const { entries, hash } = await blocklist();
  if (!force && client.player_sync?.blocklist_hash === hash) return { ok: true, skipped: true };
  const r = await panel.call(client, { method: "PUT", path: "/api/v1/platform/blocklist", body: { entries }, actor, timeoutMs: 60000 });
  // A failed push forgets the version the panel had, so the next sync sends it again.
  await Client.updateOne({ _id: id }, { $set: r.ok ? { "player_sync.blocklist_hash": hash, "player_sync.blocklist_error": "" } : { "player_sync.blocklist_hash": "", "player_sync.blocklist_error": r.error } });
  return r.ok ? { ok: true, ...r.data.data } : { ok: false, error: r.error };
};

/** Sends the blocklist to one panel (unless it already has this version and `force` is off). */
const pushBlocklist = (client, { force = false, actor = "player sync" } = {}) => {
  const id = String(client._id);
  const run = (pushing.get(id) ?? Promise.resolve()).then(() => sendBlocklist(id, { force, actor }));
  const settled = run.catch(() => {});
  pushing.set(id, settled);
  settled.then(() => {
    if (pushing.get(id) === settled) pushing.delete(id);
  });
  return run;
};

/** Sends the blocklist to every client that isn't archived. Returns [{ client, ok, banned, unbanned, error }]. */
const pushBlocklistToAll = async (actor) => {
  const clients = await Client.find({ archived: false });
  const results = await panel.forEachClient(clients, (client) => pushBlocklist(client, { force: true, actor }));
  return clients.map((c, i) => ({ client: { id: String(c._id), name: c.name }, ...results[i] }));
};

// ---- Reading a panel's players ----

const running = new Set();

/** Reads the panel's feed from the stored cursor. Returns { ok, read, done, error }. */
const readFeed = async (client, { full, actor }) => {
  let read = 0;
  const sync = full ? {} : client.player_sync ?? {};
  // After a run that caught up, start a little before where it stopped (a
  // change stamped just before its write committed could be behind the
  // cursor). After one that stopped part way (page limit, error), go on
  // exactly from there: rewinding then could re-read the same pages for ever.
  const caughtUp = sync.caught_up !== false;
  let since = sync.since ? new Date(new Date(sync.since).getTime() - (caughtUp ? REWIND_MS : 0)) : null;
  let after = caughtUp ? null : sync.after ?? null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (since) {
      q.set("since", new Date(since).toISOString());
      if (after) q.set("after", after);
    }
    const r = await panel.call(client, { path: `/api/v1/platform/players?${q}`, actor, timeoutMs: 60000 });
    if (!r.ok) {
      const error = r.status === 404 ? "This panel's version can't share its players yet (update it)." : r.error;
      await Client.updateOne({ _id: client._id }, { $set: { "player_sync.at": new Date(), "player_sync.error": error } });
      return { ok: false, read, error };
    }
    const { players = [], next = null } = r.data.data ?? {};
    await save(client, players);
    read += players.length;
    const last = players[players.length - 1];
    if (last) {
      since = next?.since ?? last.updated_at;
      after = next?.after ?? String(last.id);
    }
    const now = new Date();
    await Client.updateOne(
      { _id: client._id },
      { $set: { "player_sync.since": date(since), "player_sync.after": after, "player_sync.caught_up": !next, "player_sync.at": now, "player_sync.error": "", ...(next ? {} : { "player_sync.ok_at": now }) } },
    );
    if (!next) return { ok: true, read, done: true };
  }
  return { ok: true, read, done: false };
};

/**
 * Reads what changed on one panel since its cursor (everything, with `full`),
 * then makes sure it has the current blocklist (whether or not the read went
 * well: a panel can miss a ban change and still be behind on its players).
 * Returns { ok, read, done, error, blocklist }.
 */
const syncClient = async (client, { full = false, actor = "player sync" } = {}) => {
  const id = String(client._id);
  if (running.has(id)) return { ok: true, read: 0, done: false, busy: true };
  running.add(id);
  try {
    const result = await readFeed(client, { full, actor });
    const pushed = await pushBlocklist(client, { actor }).catch((error) => ({ ok: false, error: error.message }));
    return { ...result, blocklist: pushed };
  } finally {
    running.delete(id);
  }
};

let sweeping = false;
const syncAll = async () => {
  if (sweeping) return { skipped: true };
  sweeping = true;
  try {
    const clients = await Client.find({ archived: false });
    const results = await panel.forEachClient(clients, (c) => syncClient(c), 4);
    return { clients: clients.length, read: results.reduce((n, r) => n + (r?.read ?? 0), 0) };
  } finally {
    sweeping = false;
  }
};

let timer = null;
const startPlayerSync = () => {
  if (timer) return;
  const run = () => syncAll().catch((error) => console.error("Player sync failed:", error.message));
  timer = setInterval(run, EVERY_MS);
  timer.unref();
  setTimeout(run, 30 * 1000).unref();
};

module.exports = { syncClient, syncAll, startPlayerSync, pushBlocklist, pushBlocklistToAll, blocklist, keep, normal, normalMobile, normalEmail };
