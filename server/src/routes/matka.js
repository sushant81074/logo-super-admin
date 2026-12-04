const express = require("express");

const config = require("../config");
const { allow, audit } = require("../auth");
const svc = require("../clients.service");
const panel = require("../panel");

// The matka console: every matka client's markets, results, switches, times
// and book from one page. Each call goes to the client's own matka admin API
// (delhi-matka-api, /api/v1/admin/markets/...) over the signed channel, where
// it acts as the provider's stand-in superadmin named after the person here.
// One client failing never stops the others: each answers on its own.
//
// Markets are matched across clients by their slug. Money from matka is in
// paise; everything here answers in rupees.
const router = express.Router();

const ADMIN = "/api/v1/admin/markets";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;
// The same check matka makes on every market time (lib/validate.js timeOfDay).
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
// The market times that can be edited from here (Kalyan has the two in the middle too).
const TIME_FIELDS = ["betOpenTime", "openCloseTime", "openResultTime", "betCloseTime", "resultTime"];

const bad = (res, message) => res.status(400).json({ status: false, message });
const rupees = (paise) => Math.round(Number(paise ?? 0)) / 100;

/** Today in the clients' timezone, as matka names its game days. */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** The matka clients asked for ("all", ids or codes); games clients are left out. */
const matkaClients = async (which) => {
  const list = typeof which === "string" && which !== "all" ? which.split(",").filter(Boolean) : which;
  return (await svc.pick(list)).filter((c) => c.product === "matka");
};

const clientRef = (c) => ({ id: String(c._id), code: c.code, name: c.name });

/** What went wrong on a matka call: its code, and its message with the field details. */
const failure = (r) => {
  const error = r.data && typeof r.data === "object" ? r.data.error : null;
  const details = Array.isArray(error?.details) ? error.details.map((d) => d.message).filter(Boolean) : [];
  return { code: error?.code ?? null, message: [r.error, ...details].filter(Boolean).join(" ") };
};

/** One call to a client's matka admin, named after the person acting. */
const admin = (req, c, path, { method = "GET", body, timeoutMs } = {}) => panel.call(c, { method, path: `${ADMIN}${path}`, body, actor: req.user.email, timeoutMs });

/** A market's editable values (the form matka describes) as one flat object. */
const valuesOf = (m) => Object.fromEntries((m.groups ?? []).flatMap((g) => g.fields ?? []).map((f) => [f.key, f.value]));

/**
 * Where a round's result stands: none (no round that day), pending, open_declared
 * (Kalyan: the open panna is out), declared, or void.
 */
const resultState = (round) => {
  if (!round) return "none";
  if (round.status === "void") return "void";
  if (round.gameType === "kalyan") return round.closePanna ? "declared" : round.openPanna ? "open_declared" : "pending";
  return round.resultNumber ? "declared" : "pending";
};

const roundView = (round) =>
  round
    ? {
        id: round.id,
        status: round.status,
        result_state: resultState(round),
        display_result: round.displayResult ?? null,
        result_number: round.resultNumber ?? null,
        open_panna: round.openPanna ?? null,
        close_panna: round.closePanna ?? null,
        next_declaration: round.nextDeclaration ?? null,
        bet_close_at: round.betCloseAt ?? null,
        result_at: round.resultDeclareAt ?? null,
        bets: round.totals?.betCount ?? 0,
        stake: rupees(round.totals?.stake),
      }
    : null;

/** A client's markets and its rounds for a day: { ok, error, markets, rounds }. */
const readClient = async (req, c, date) => {
  const [markets, rounds] = await Promise.all([admin(req, c, ""), admin(req, c, `/rounds?gameDate=${date}`)]);
  if (!markets.ok) return { ok: false, error: failure(markets).message };
  if (!rounds.ok) return { ok: false, error: failure(rounds).message };
  return { ok: true, markets: markets.data.data ?? [], rounds: rounds.data.data ?? [] };
};

/** The day asked for (today by default), or null when it isn't a day. */
const dayOf = (value) => {
  if (value === undefined || value === "") return today();
  return DAY.test(String(value)) ? String(value) : null;
};

// ---- Markets across clients --------------------------------------------------

// Every market on every matka client, one row per market (by slug), with each
// client's switch, times and where that day's result stands.
router.get("/matka/markets", allow("panel.read"), async (req, res) => {
  const date = dayOf(req.query.date);
  if (!date) return bad(res, "date must be a day (YYYY-MM-DD).");
  const clients = await matkaClients(req.query.clients ?? "all");
  const results = await panel.forEachClient(clients, (c) => readClient(req, c, date));
  const markets = new Map();
  clients.forEach((c, i) => {
    const r = results[i];
    if (!r.ok) return;
    for (const m of r.markets) {
      if (!markets.has(m.slug)) markets.set(m.slug, { slug: m.slug, name: m.name, game_type: m.gameType ?? "delhi", clients: [] });
      const values = valuesOf(m);
      const round = r.rounds.find((x) => x.marketSlug === m.slug && x.gameDate === date) ?? null;
      markets.get(m.slug).clients.push({
        client: String(c._id),
        market_id: m.id,
        game_type: m.gameType ?? "delhi",
        on: Boolean(m.isActive),
        times: Object.fromEntries(TIME_FIELDS.filter((k) => values[k] !== undefined).map((k) => [k, values[k] ?? null])),
        active_days: values.activeDays ?? null,
        round: roundView(round),
      });
    }
  });
  res.json({
    status: true,
    data: {
      date,
      clients: clients.map((c, i) => ({ ...clientRef(c), ok: Boolean(results[i]?.ok), error: results[i]?.ok ? null : results[i]?.error ?? "No answer." })),
      markets: [...markets.values()].sort((a, b) => a.name.localeCompare(b.name)),
    },
  });
});

// ---- Results ----------------------------------------------------------------

/**
 * Checks a declaration as matka would before anything is sent: a market, a day,
 * and a 2-digit number (Delhi) or a session and a 3-digit panna (Kalyan). Each
 * client's own game is checked again against its round.
 */
const readDeclaration = (body = {}) => {
  const slug = String(body.slug ?? "");
  const date = dayOf(body.date);
  const value = String(body.value ?? "").trim();
  const session = body.session === undefined || body.session === null || body.session === "" ? null : String(body.session);
  if (!SLUG.test(slug)) return { error: "Choose a market." };
  if (!date) return { error: "date must be a day (YYYY-MM-DD)." };
  if (session !== null && !["open", "close"].includes(session)) return { error: "session must be open or close." };
  if (!/^\d{2,3}$/.test(value)) return { error: "Enter the result: a 2-digit number (Delhi markets) or a 3-digit panna (Kalyan markets)." };
  if (value.length === 3 && !session) return { error: "A panna needs its session: open or close." };
  return { slug, date, value, session };
};

/** The body matka's declare (and its preview) takes for this round, or an error. */
const declareBody = (round, { value, session }, confirm) => {
  if (round.gameType === "kalyan") {
    if (!/^\d{3}$/.test(value)) return { error: "This is a Kalyan market: enter a 3-digit panna." };
    if (!session) return { error: "This is a Kalyan market: choose the open or close session." };
    return { body: { phase: session, panna: value, ...(confirm ? { confirmPanna: value } : {}) } };
  }
  if (!/^\d{2}$/.test(value)) return { error: "This market has one 2-digit result." };
  return { body: { resultNumber: value, ...(confirm ? { confirmResultNumber: value } : {}) } };
};

/** True when what is being declared is already out on this round. */
const alreadyOut = (round, session) => {
  if (round.status === "void") return false;
  if (round.gameType === "kalyan") return session === "close" ? Boolean(round.closePanna) : Boolean(round.openPanna);
  return Boolean(round.resultNumber);
};

/**
 * Why this round can't take the declaration yet, or null when it can: matka's own
 * `nextDeclaration` says what the round owes now (Delhi: result; Kalyan: open, then close).
 */
const notDue = (round, session) => {
  if (round.status === "void") return { state: "failed", error: "This round was cancelled (void)." };
  if (round.gameType === "kalyan" && session === "close" && !round.openPanna) return { state: "failed", error: "Declare the open panna first." };
  const due = round.gameType === "kalyan" ? session : "result";
  if (round.nextDeclaration !== due) return { state: "betting_open", error: "Betting has not closed for this round yet." };
  return null;
};

/** The round of this market on this day on one client, or why there is none. */
const findRound = async (req, c, { slug, date }) => {
  const r = await admin(req, c, `/rounds?gameDate=${date}`);
  if (!r.ok) return { state: "failed", error: failure(r).message };
  const round = (r.data.data ?? []).find((x) => x.marketSlug === slug && x.gameDate === date);
  if (round) return { round };
  // No round: either the client has no such market, or it didn't run that day.
  const markets = await admin(req, c, "");
  if (markets.ok && !(markets.data.data ?? []).some((m) => m.slug === slug)) return { state: "no_market", error: "This client has no such market." };
  return { state: "no_round", error: `No round of this market on ${date}.` };
};

const previewView = (p) => ({
  payout: rupees(p.payout),
  bets: p.bets ?? 0,
  total_stake: rupees(p.totalStake),
  total_bets: p.totalBets ?? 0,
  net: rupees(p.net),
  rank_by_cost: p.rankByCost ?? null,
  worst: p.worst ? { result: p.worst.result, payout: rupees(p.worst.payout) } : null,
  // Kalyan: the panna as matka normalises it (821 → 128), its ank, the jodi it makes.
  panna: p.panna ?? null,
  ank: p.ank ?? null,
  jodi: p.jodi ?? null,
  display_result: p.displayResult ?? p.resultNumber ?? null,
});

/** One client's part of a preview or a declaration. */
const declareOn = async (req, c, input, { confirm }) => {
  const found = await findRound(req, c, input);
  if (!found.round) return { ok: false, state: found.state, error: found.error };
  const { round } = found;
  if (alreadyOut(round, input.session)) return { ok: false, state: "already_declared", round: roundView(round), error: `Already declared: ${round.displayResult ?? round.resultNumber}.` };
  const built = declareBody(round, input, confirm);
  if (built.error) return { ok: false, state: "failed", round: roundView(round), error: built.error };
  const waiting = notDue(round, input.session);
  if (waiting) return { ok: false, ...waiting, round: roundView(round) };
  const path = `/rounds/${round.id}/declare${confirm ? "" : "/preview"}`;
  // Declaring settles the round there and then, which can take a while on a busy round.
  const r = await admin(req, c, path, { method: "POST", body: built.body, timeoutMs: confirm ? 120000 : 30000 });
  if (!r.ok) {
    const { code, message } = failure(r);
    const state = { ALREADY_DECLARED: "already_declared", BETTING_STILL_OPEN: "betting_open" }[code] ?? "failed";
    return { ok: false, state, code, round: roundView(round), error: message };
  }
  const data = r.data.data ?? {};
  if (!confirm) return { ok: true, state: "ready", round: roundView(round), preview: previewView(data) };
  const s = data.settlement ?? {};
  return {
    ok: true,
    state: "declared",
    round: roundView({ ...round, ...(data.round ?? {}) }),
    settlement: { total_stake: rupees(s.totalStake), total_payout: rupees(s.totalPayout), paid_users: s.paidUsers ?? 0 },
    reopened: Boolean(data.reopened),
  };
};

const declareRows = (clients, results) =>
  clients.map((c, i) => {
    const { ok = false, state = "failed", error = null, code = null, round = null, preview = null, settlement = null, reopened = false } = results[i] ?? {};
    // `code` is the client's; matka's own error code goes beside it.
    return { ...clientRef(c), ok, state, error_code: code, error, round, preview, settlement, reopened };
  });

const countStates = (rows) => rows.reduce((n, r) => ({ ...n, [r.state]: (n[r.state] ?? 0) + 1 }), {});

// What declaring this result would cost on each client, before anything is declared.
router.post("/matka/results/preview", allow("panel.operate", "bulk.run"), async (req, res) => {
  const input = readDeclaration(req.body);
  if (input.error) return bad(res, input.error);
  const clients = await matkaClients(req.body?.clients ?? "all");
  if (!clients.length) return bad(res, "No matka clients chosen.");
  const rows = declareRows(clients, await panel.forEachClient(clients, (c) => declareOn(req, c, input, { confirm: false })));
  const ready = rows.filter((r) => r.state === "ready");
  const sum = (key) => Math.round(ready.reduce((n, r) => n + (r.preview?.[key] ?? 0), 0) * 100) / 100;
  res.json({ status: true, data: { ...input, results: rows, states: countStates(rows), totals: { clients: ready.length, stake: sum("total_stake"), payout: sum("payout"), net: sum("net") } } });
});

// Declares the result on each chosen client (each settles its own round).
// `confirm` must repeat the value: a stale or mistyped form is refused here.
router.post("/matka/results/declare", allow("panel.operate", "bulk.run"), async (req, res) => {
  const input = readDeclaration(req.body);
  if (input.error) return bad(res, input.error);
  if (String(req.body?.confirm ?? "").trim() !== input.value) return bad(res, "The confirmation does not match the result you entered.");
  const clients = await matkaClients(req.body?.clients ?? "all");
  if (!clients.length) return bad(res, "No matka clients chosen.");
  const rows = declareRows(clients, await panel.forEachClient(clients, (c) => declareOn(req, c, input, { confirm: true })));
  for (const r of rows.filter((x) => x.state !== "no_market")) {
    audit(req, "matka.declare", { client: r.id, detail: { market: input.slug, date: input.date, session: input.session, value: input.value, outcome: r.state, error: r.error } });
  }
  const states = countStates(rows);
  res.json({ status: true, message: `Declared on ${states.declared ?? 0} client${states.declared === 1 ? "" : "s"}${states.failed ? `, ${states.failed} failed` : ""}.`, data: { ...input, results: rows, states } });
});

// ---- Switches and times -----------------------------------------------------

/** Finds this market on a client and sends it `changes` (matka validates them again). */
const changeMarket = async (req, c, slug, changes) => {
  const list = await admin(req, c, "");
  if (!list.ok) return { ok: false, state: "failed", error: failure(list).message };
  const market = (list.data.data ?? []).find((m) => m.slug === slug);
  if (!market) return { ok: false, state: "no_market", error: "This client has no such market." };
  const kalyanOnly = ["openCloseTime", "openResultTime"];
  // A Delhi market has no session times: leave them out rather than be refused for them.
  const send = (market.gameType ?? "delhi") === "kalyan" ? changes : Object.fromEntries(Object.entries(changes).filter(([k]) => !kalyanOnly.includes(k)));
  if (!Object.keys(send).length) return { ok: false, state: "failed", error: "Nothing to change on this market." };
  const r = await admin(req, c, `/${market.id}`, { method: "PATCH", body: { changes: send } });
  if (!r.ok) return { ok: false, state: "failed", error: failure(r).message };
  const data = r.data.data ?? {};
  // Matka asks a second time about unusual values; times and the switch have none.
  if (data.saved === false) return { ok: false, state: "failed", error: (data.warnings ?? []).map((w) => w.message).join(" ") || "Not saved." };
  return { ok: true, state: "saved", data: { on: data.market?.isActive ?? null, schedule: data.schedule ?? null, note: data.note ?? null } };
};

const changeRows = (clients, results) =>
  clients.map((c, i) => {
    const { ok = false, state = "failed", error = null, data = null } = results[i] ?? {};
    return { ...clientRef(c), ok, state, error, data };
  });

const summary = (rows) => ({ done: rows.filter((r) => r.ok).length, failed: rows.filter((r) => !r.ok && r.state !== "no_market").length, skipped: rows.filter((r) => r.state === "no_market").length });

// A market on or off on the chosen clients. Off takes it out of the app at once
// (today's round included); bets already placed stay until settled or voided.
router.put("/matka/markets/switch", allow("panel.operate", "bulk.run"), async (req, res) => {
  const { slug, on, clients: which = "all", reason = "" } = req.body ?? {};
  if (!SLUG.test(String(slug ?? "")) || typeof on !== "boolean") return bad(res, "Send the market and on (true or false).");
  const clients = await matkaClients(which);
  if (!clients.length) return bad(res, "No matka clients chosen.");
  const rows = changeRows(clients, await panel.forEachClient(clients, (c) => changeMarket(req, c, slug, { isActive: on })));
  audit(req, "matka.market_switch", { detail: { market: slug, on, reason, clients: rows.filter((r) => r.state !== "no_market").map((r) => r.code), ...summary(rows) } });
  res.json({ status: true, data: { ...summary(rows), results: rows } });
});

// New times for a market on the chosen clients (HH:mm, in the clients' timezone).
// They apply from the next round; today's keeps the times it was made with.
router.put("/matka/markets/times", allow("panel.operate", "bulk.run"), async (req, res) => {
  const { slug, times, clients: which = "all" } = req.body ?? {};
  if (!SLUG.test(String(slug ?? ""))) return bad(res, "Choose a market.");
  const changes = {};
  for (const key of TIME_FIELDS) {
    const value = times?.[key];
    if (value === undefined || value === null || value === "") continue;
    if (!TIME.test(String(value))) return bad(res, `${key}: use 24-hour HH:mm, e.g. 14:45.`);
    changes[key] = String(value);
  }
  if (!Object.keys(changes).length) return bad(res, "Give at least one time to change.");
  const clients = await matkaClients(which);
  if (!clients.length) return bad(res, "No matka clients chosen.");
  const rows = changeRows(clients, await panel.forEachClient(clients, (c) => changeMarket(req, c, slug, changes)));
  audit(req, "matka.market_times", { detail: { market: slug, times: changes, clients: rows.filter((r) => r.state !== "no_market").map((r) => r.code), ...summary(rows) } });
  res.json({ status: true, data: { ...summary(rows), results: rows } });
});

// ---- The book ---------------------------------------------------------------

// What each possible result would cost across clients for one market and day,
// from the bets still open (matka's own liability table per round, added up),
// and what is staked on each number. Kalyan: one session at a time.
router.get("/matka/book", allow("panel.read"), async (req, res) => {
  const slug = String(req.query.slug ?? "");
  const date = dayOf(req.query.date);
  const asked = req.query.session ? String(req.query.session) : null;
  if (!SLUG.test(slug)) return bad(res, "Choose a market.");
  if (!date) return bad(res, "date must be a day (YYYY-MM-DD).");
  if (asked && !["open", "close"].includes(asked)) return bad(res, "session must be open or close.");
  const clients = await matkaClients(req.query.clients ?? "all");

  const found = await panel.forEachClient(clients, (c) => findRound(req, c, { slug, date }));
  const rounds = found.map((f) => f.round ?? null);
  const kalyan = rounds.some((r) => r?.gameType === "kalyan");
  // Kalyan: the open session until every client has its open panna, then the close.
  const session = kalyan ? asked ?? (rounds.some((r) => r && r.gameType === "kalyan" && !r.openPanna && r.status !== "void") ? "open" : "close") : null;
  const books = await panel.forEachClient(clients, async (c) => {
    const round = rounds[clients.indexOf(c)];
    if (!round) return null;
    const r = await admin(req, c, `/rounds/${round.id}/liability${session ? `?phase=${session}` : ""}`, { timeoutMs: 30000 });
    return r.ok ? { ok: true, book: r.data.data } : { ok: false, error: failure(r).message };
  });

  const outcomes = new Map();
  const selections = new Map();
  const rows = clients.map((c, i) => {
    const f = found[i];
    const b = books[i];
    const base = { ...clientRef(c), round: roundView(rounds[i]) };
    if (!rounds[i]) return { ...base, ok: false, state: f.state ?? "failed", error: f.error ?? "No answer." };
    if (!b?.ok) return { ...base, ok: false, state: "failed", error: b?.error ?? "No answer." };
    const book = b.book;
    for (const o of book.outcomes ?? []) {
      const row = outcomes.get(o.result) ?? { result: o.result, ank: o.ank ?? null, payout: 0, bets: 0 };
      row.payout += o.payout ?? 0;
      row.bets += o.bets ?? 0;
      outcomes.set(o.result, row);
    }
    for (const s of book.selections ?? []) {
      const row = selections.get(s.key) ?? { key: s.key, label: s.label ?? s.key, bet_type: s.betType ?? null, stake: 0, payout: 0, bets: 0 };
      row.stake += s.stake ?? 0;
      row.payout += s.payout ?? 0;
      row.bets += s.bets ?? 0;
      selections.set(s.key, row);
    }
    return { ...base, ok: true, state: "ok", total_stake: rupees(book.totalStake), total_bets: book.totalBets ?? 0, worst: book.worst ? { result: book.worst.result, payout: rupees(book.worst.payout) } : null, open_panna: book.openPanna ?? null };
  });

  const answered = rows.filter((r) => r.ok);
  const totalStake = Math.round(answered.reduce((n, r) => n + r.total_stake, 0) * 100) / 100;
  const outcomeRows = [...outcomes.values()]
    .map((o) => ({ ...o, payout: rupees(o.payout), net: Math.round((totalStake - rupees(o.payout)) * 100) / 100 }))
    .sort((a, b) => b.payout - a.payout || String(a.result).localeCompare(String(b.result)));
  res.json({
    status: true,
    data: {
      slug,
      date,
      game_type: kalyan ? "kalyan" : "delhi",
      session,
      clients: rows,
      total_stake: totalStake,
      total_bets: answered.reduce((n, r) => n + r.total_bets, 0),
      worst: outcomeRows[0] ?? null,
      outcomes: outcomeRows,
      selections: [...selections.values()].map((s) => ({ ...s, stake: rupees(s.stake), payout: rupees(s.payout) })).sort((a, b) => b.stake - a.stake || b.bets - a.bets),
    },
  });
});

module.exports = router;
