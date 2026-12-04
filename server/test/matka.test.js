// The matka console (routes/matka.js) against small stand-in matka panels:
// each one checks the control panel's signature like delhi-matka-api does
// (modules/platform/platform.service.js) and answers its admin market routes
// in matka's own shapes and envelope (paise, { success, data } / { success:
// false, error }). Covers fan-out, a client that doesn't answer, a client
// that already has the result, and roles that may only look.
const assert = require("node:assert/strict");
const http = require("http");
const { after, before, describe, test } = require("node:test");

// Before anything loads the control panel's config.
process.env.MASTER_KEY = "test-master-key-0123456789abcdef0123456789";
const totp = require("../src/totp");
const { sha256, signatureFor } = require("../src/crypto");

const DAY = "2026-12-01";

let control;
let mongo;
let owner;
const panels = {};

// ---- A stand-in matka panel ----

const field = (key, value) => ({ key, value });
const market = (id, slug, name, gameType, times) => ({
  id,
  slug,
  name,
  gameType,
  isActive: true,
  times,
  activeDays: [0, 1, 2, 3, 4, 5, 6],
});
const describe_ = (m) => ({
  id: m.id,
  name: m.name,
  slug: m.slug,
  isActive: m.isActive,
  gameType: m.gameType,
  groups: [
    { key: "availability", fields: [field("isActive", m.isActive)] },
    { key: "schedule", fields: [...Object.entries(m.times).map(([k, v]) => field(k, v)), field("activeDays", m.activeDays)] },
  ],
});
const round = (id, slug, gameType, extra = {}) => ({
  id,
  marketSlug: slug,
  gameDate: DAY,
  gameType,
  status: "closed",
  resultNumber: null,
  openPanna: null,
  closePanna: null,
  displayResult: null,
  totals: { betCount: 3, stake: 30000 },
  ...extra,
});

/** Liability in paise: 47 costs 9000 rupees, 12 costs 900, the rest nothing. */
const liability = (r, stake) => ({
  roundId: r.id,
  gameType: r.gameType,
  totalStake: stake,
  totalBets: 3,
  outcomes: [
    { result: "47", payout: 900000, bets: 1, net: stake - 900000 },
    { result: "12", payout: 90000, bets: 1, net: stake - 90000 },
    { result: "00", payout: 0, bets: 0, net: stake },
  ],
  worst: { result: "47", payout: 900000 },
  selections: [{ key: "jodi:47", label: "47", betType: "jodi", stake: stake / 2, payout: 900000, bets: 1 }],
});

const startPanel = async (code, { markets, rounds, stake = 30000 }) => {
  const state = { code, key: null, markets, rounds, actors: [], calls: [] };
  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const ok = (res, data) => send(res, 200, { success: true, data });
  const fail = (res, status, code_, message, details) => send(res, status, { success: false, error: { code: code_, message, ...(details ? { details } : {}) } });
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const h = (name) => String(req.headers[name] ?? "");
      const expected = signatureFor(state.key ?? "-", { client: code, ts: h("x-platform-ts"), nonce: h("x-platform-nonce"), method: req.method, url: req.url, bodyHash: sha256(raw), actor: h("x-platform-actor") });
      if (h("x-platform-client") !== code || h("x-platform-sig") !== expected) return fail(res, 401, "PLATFORM_REFUSED", "The request could not be verified.");
      state.actors.push(decodeURIComponent(h("x-platform-actor")));
      state.calls.push(`${req.method} ${req.url.split("?")[0]}`);
      const body = raw ? JSON.parse(raw) : {};
      const url = new URL(req.url, "http://panel");
      const p = url.pathname.replace("/api/v1/admin/markets", "");
      const byId = (id) => state.rounds.find((r) => r.id === id);

      if (req.method === "GET" && p === "") return ok(res, state.markets.map(describe_));
      // What each round owes now, as matka works it out (markets.admin.js nextDeclaration).
      const owes = (r) => (["void", "settled"].includes(r.status) ? null : r.gameType === "kalyan" ? (!r.openPanna ? "open" : !r.closePanna && r.status === "closed" ? "close" : null) : !r.resultNumber && r.status === "closed" ? "result" : null);
      if (req.method === "GET" && p === "/rounds") return ok(res, state.rounds.filter((r) => r.gameDate === url.searchParams.get("gameDate")).map((r) => ({ ...r, nextDeclaration: owes(r) })));
      let m = p.match(/^\/rounds\/(\w+)\/liability$/);
      if (req.method === "GET" && m) return byId(m[1]) ? ok(res, liability(byId(m[1]), stake)) : fail(res, 404, "NOT_FOUND", "Round not found.");
      m = p.match(/^\/rounds\/(\w+)\/declare(\/preview)?$/);
      if (req.method === "POST" && m) {
        const r = byId(m[1]);
        if (!r) return fail(res, 404, "NOT_FOUND", "Round not found.");
        if (r.gameType === "kalyan") {
          if (m[2]) return ok(res, { phase: body.phase, panna: body.panna, totalStake: stake, totalBets: 3, payout: 0, bets: 0, net: stake, rankByCost: 200, worst: { result: "128", payout: 50000 } });
          if (body.panna !== body.confirmPanna) return fail(res, 400, "BAD_REQUEST", "The confirmation does not match the panna you entered.");
          r[body.phase === "open" ? "openPanna" : "closePanna"] = body.panna;
          return ok(res, { round: { ...r }, phase: body.phase, settlement: { totalStake: stake, totalPayout: 0, paidUsers: 0 } });
        }
        if (!/^\d{2}$/.test(body.resultNumber ?? "")) return fail(res, 422, "VALIDATION_ERROR", "Please check the highlighted fields.", [{ field: "resultNumber", message: "Enter two digits." }]);
        if (r.resultNumber) return fail(res, 422, "ALREADY_DECLARED", `The result for this round is already ${r.resultNumber}.`);
        const out = liability(r, stake).outcomes.find((o) => o.result === body.resultNumber) ?? { payout: 0, bets: 0 };
        if (m[2]) return ok(res, { resultNumber: body.resultNumber, totalStake: stake, totalBets: 3, payout: out.payout, bets: out.bets, net: stake - out.payout, rankByCost: 1, worst: { result: "47", payout: 900000 } });
        if (body.resultNumber !== body.confirmResultNumber) return fail(res, 400, "BAD_REQUEST", "The confirmation does not match the number you entered.");
        Object.assign(r, { resultNumber: body.resultNumber, displayResult: body.resultNumber, status: "settled" });
        return ok(res, { round: { ...r }, settlement: { totalStake: stake, totalPayout: out.payout, paidUsers: out.bets } });
      }
      m = p.match(/^\/(\w+)$/);
      if (req.method === "PATCH" && m) {
        const mk = state.markets.find((x) => x.id === m[1]);
        if (!mk) return fail(res, 404, "NOT_FOUND", "Market not found.");
        const errors = [];
        for (const [k, v] of Object.entries(body.changes ?? {})) {
          if (k === "isActive") mk.isActive = v;
          else if (["openCloseTime", "openResultTime"].includes(k) && mk.gameType !== "kalyan") errors.push({ field: k, message: `${k} does not apply to a delhi market.` });
          else if (k in mk.times || ["betOpenTime", "betCloseTime", "resultTime"].includes(k)) mk.times[k] = v;
          else errors.push({ field: k, message: "That is not an editable field." });
        }
        if (errors.length) return fail(res, 422, "VALIDATION_ERROR", "Some values cannot be saved.", errors);
        return ok(res, { saved: true, warnings: [], market: describe_(mk), schedule: { opens: mk.times.betOpenTime }, note: "Applies from the next round." });
      }
      return fail(res, 404, "NOT_FOUND", "Not found.");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  state.origin = `http://127.0.0.1:${server.address().port}`;
  state.stop = () => new Promise((r) => server.close(r));
  return state;
};

// ---- The control panel ----

const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(";")[0];

const call = async (method, url, { cookie, body } = {}) => {
  const res = await fetch(control.origin + url, {
    method,
    headers: { "content-type": "application/json", "x-sa": "1", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null), res };
};

const signIn = async (email, password) => {
  const r = await call("POST", "/api/auth/login", { body: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cookie = cookieOf(r.res);
  if (r.body.data.two_factor?.setup_required) {
    const setup = await call("POST", "/api/auth/2fa/setup", { cookie, body: {} });
    assert.equal(setup.status, 200, JSON.stringify(setup.body));
    const on = await call("POST", "/api/auth/2fa/enable", { cookie, body: { code: totp.now(setup.body.data.secret) } });
    assert.equal(on.status, 200, JSON.stringify(on.body));
  }
  return cookie;
};

const register = async (code, name, apiUrl, product = "matka") => {
  const r = await call("POST", "/api/clients", { cookie: owner, body: { code, name, api_url: apiUrl, product } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (panels[code]) panels[code].key = r.body.data.platform_key;
  return r.body.data.client;
};

before(async () => {
  const { MongoMemoryServer } = require("mongodb-memory-server");
  mongo = await MongoMemoryServer.create();
  const mongoose = require("mongoose");
  await mongoose.connect(mongo.getUri("control-matka"));
  const { createApp } = require("../src/app");
  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  control = { origin: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((r) => server.close(r)) };

  const { User } = require("../src/models");
  const { hashPassword } = require("../src/auth");
  await User.create({ name: "Owner", email: "owner@x.test", role: "owner", password: await hashPassword("owner-password") });
  owner = await signIn("owner@x.test", "owner-password");

  // Alpha: Gali (Delhi, waiting for its result) and Kalyan Day. Beta: Gali, already declared 12.
  panels.alpha = await startPanel("alpha", {
    markets: [market("a1", "gali", "Gali", "delhi", { betOpenTime: "09:00", betCloseTime: "23:00", resultTime: "23:30" }), market("a2", "kalyan-day", "Kalyan Day", "kalyan", { betOpenTime: "09:00", openCloseTime: "13:00", openResultTime: "13:15", betCloseTime: "15:00", resultTime: "15:15" })],
    rounds: [round("ra1", "gali", "delhi"), round("ra2", "kalyan-day", "kalyan")],
  });
  panels.beta = await startPanel("beta", {
    markets: [market("b1", "gali", "Gali", "delhi", { betOpenTime: "10:00", betCloseTime: "23:00", resultTime: "23:30" }), market("b2", "disawar", "Disawar", "delhi", { betOpenTime: "09:00", betCloseTime: "04:30", resultTime: "05:00" })],
    rounds: [round("rb1", "gali", "delhi", { resultNumber: "12", displayResult: "12", status: "settled" }), round("rb2", "disawar", "delhi", { status: "open" })],
    stake: 50000,
  });
  await register("alpha", "Alpha Matka", panels.alpha.origin);
  await register("beta", "Beta Matka", panels.beta.origin);
  // A matka client whose panel is down, and a games client the console must leave alone.
  await register("gamma", "Gamma Matka", "http://127.0.0.1:9");
  await register("games", "Games Panel", "http://127.0.0.1:9", "games");
});

after(async () => {
  await control?.stop();
  await require("mongoose").disconnect();
  await mongo?.stop();
  for (const p of Object.values(panels)) await p.stop();
});

describe("matka console", () => {
  test("markets across clients: one row per market, the client that is down listed, games clients left out", async () => {
    const r = await call("GET", `/api/matka/markets?date=${DAY}`, { cookie: owner });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const { clients, markets } = r.body.data;
    assert.deepEqual(clients.map((c) => c.code).sort(), ["alpha", "beta", "gamma"]);
    const gamma = clients.find((c) => c.code === "gamma");
    assert.equal(gamma.ok, false);
    assert.match(gamma.error, /reach/i);
    const gali = markets.find((m) => m.slug === "gali");
    assert.equal(gali.clients.length, 2);
    const states = Object.fromEntries(gali.clients.map((c) => [clients.find((x) => x.id === c.client).code, c.round.result_state]));
    assert.deepEqual(states, { alpha: "pending", beta: "declared" });
    assert.equal(gali.clients.find((c) => c.market_id === "b1").times.betOpenTime, "10:00");
    const kalyan = markets.find((m) => m.slug === "kalyan-day");
    assert.equal(kalyan.game_type, "kalyan");
    assert.equal(kalyan.clients[0].times.openCloseTime, "13:00");
    assert.equal((await call("GET", "/api/matka/markets?date=1-2-3", { cookie: owner })).status, 400);
    // Every call carried the person's name to the panel.
    assert.ok(panels.alpha.actors.every((a) => a === "owner@x.test"));
  });

  test("the book: what each result costs, added up across clients, in rupees", async () => {
    const r = await call("GET", `/api/matka/book?slug=gali&date=${DAY}`, { cookie: owner });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const book = r.body.data;
    assert.equal(book.total_stake, 800, "300 on alpha + 500 on beta");
    assert.equal(book.worst.result, "47");
    assert.equal(book.worst.payout, 18000, "9000 on each client");
    assert.equal(book.outcomes.find((o) => o.result === "47").net, 800 - 18000);
    assert.equal(book.selections[0].stake, 400);
    const gamma = book.clients.find((c) => c.code === "gamma");
    assert.equal(gamma.ok, false);
    assert.equal(book.clients.filter((c) => c.ok).length, 2);
    assert.equal((await call("GET", "/api/matka/book?slug=Bad Slug", { cookie: owner })).status, 400);
  });

  test("declare: refused input, then a preview, then one declaration for many clients with each outcome", async () => {
    const base = { slug: "gali", date: DAY };
    assert.equal((await call("POST", "/api/matka/results/preview", { cookie: owner, body: { ...base, value: "4" } })).status, 400);
    assert.equal((await call("POST", "/api/matka/results/preview", { cookie: owner, body: { ...base, value: "128" } })).status, 400, "a panna needs a session");
    assert.equal((await call("POST", "/api/matka/results/preview", { cookie: owner, body: { ...base, date: "today", value: "47" } })).status, 400);

    const before = panels.alpha.calls.length;
    const preview = await call("POST", "/api/matka/results/preview", { cookie: owner, body: { ...base, value: "47" } });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const byCode = (rows) => Object.fromEntries(rows.map((x) => [x.code, x]));
    let rows = byCode(preview.body.data.results);
    assert.equal(rows.alpha.state, "ready");
    assert.equal(rows.alpha.preview.payout, 9000);
    assert.equal(rows.beta.state, "already_declared");
    assert.equal(rows.gamma.state, "failed");
    assert.equal(preview.body.data.totals.payout, 9000);
    assert.equal(panels.alpha.rounds[0].resultNumber, null, "a preview declares nothing");
    assert.ok(panels.alpha.calls.slice(before).every((c) => !c.endsWith("/declare")));

    const mismatch = await call("POST", "/api/matka/results/declare", { cookie: owner, body: { ...base, value: "47", confirm: "74" } });
    assert.equal(mismatch.status, 400);

    const done = await call("POST", "/api/matka/results/declare", { cookie: owner, body: { ...base, value: "47", confirm: "47" } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    rows = byCode(done.body.data.results);
    assert.equal(rows.alpha.state, "declared");
    assert.equal(rows.alpha.settlement.total_payout, 9000);
    assert.equal(rows.beta.state, "already_declared");
    assert.equal(rows.gamma.state, "failed");
    assert.equal(panels.alpha.rounds[0].resultNumber, "47");
    assert.equal(panels.beta.rounds[0].resultNumber, "12", "the declared client is untouched");

    // Declaring again is harmless: every client says it already has it.
    const again = await call("POST", "/api/matka/results/declare", { cookie: owner, body: { ...base, value: "47", confirm: "47", clients: ["alpha"] } });
    assert.equal(again.body.data.results[0].state, "already_declared");

    // Each attempt is in the activity log, under its client.
    const { Audit, Client } = require("../src/models");
    const alpha = await Client.findOne({ code: "alpha" });
    const logged = await Audit.find({ action: "matka.declare", client: alpha._id }).sort({ createdAt: 1 }).lean();
    assert.equal(logged.length, 2);
    assert.equal(logged[0].actor, "owner@x.test");
    assert.equal(logged[0].detail.outcome, "declared");
  });

  test("declare: a round still taking bets is held back, not sent", async () => {
    const calls = panels.beta.calls.length;
    const r = await call("POST", "/api/matka/results/declare", { cookie: owner, body: { slug: "disawar", date: DAY, value: "05", confirm: "05", clients: ["beta"] } });
    assert.equal(r.body.data.results[0].state, "betting_open", JSON.stringify(r.body));
    assert.ok(panels.beta.calls.slice(calls).every((c) => !c.includes("/declare")));
    assert.equal(panels.beta.rounds[1].resultNumber, null);
  });

  test("declare a Kalyan session: the panna and session go to the panel; a 2-digit number is refused for it", async () => {
    const base = { slug: "kalyan-day", date: DAY, clients: ["alpha"] };
    const wrong = await call("POST", "/api/matka/results/declare", { cookie: owner, body: { ...base, value: "47", confirm: "47" } });
    assert.equal(wrong.body.data.results[0].state, "failed");
    assert.match(wrong.body.data.results[0].error, /3-digit panna/);
    const open = await call("POST", "/api/matka/results/declare", { cookie: owner, body: { ...base, session: "open", value: "128", confirm: "128" } });
    assert.equal(open.body.data.results[0].state, "declared", JSON.stringify(open.body));
    assert.equal(panels.alpha.rounds[1].openPanna, "128");
    const markets = await call("GET", `/api/matka/markets?date=${DAY}`, { cookie: owner });
    const kalyan = markets.body.data.markets.find((m) => m.slug === "kalyan-day");
    assert.equal(kalyan.clients[0].round.result_state, "open_declared");
  });

  test("switches and times across clients; matka's own refusals are relayed per client", async () => {
    const off = await call("PUT", "/api/matka/markets/switch", { cookie: owner, body: { slug: "gali", on: false } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.data.done, 2);
    assert.equal(off.body.data.failed, 1, "gamma is down");
    assert.equal(panels.alpha.markets[0].isActive, false);
    assert.equal(panels.beta.markets[0].isActive, false);
    // A market only one client has: the others are skipped, not failed.
    const kal = await call("PUT", "/api/matka/markets/switch", { cookie: owner, body: { slug: "kalyan-day", on: false, clients: ["alpha", "beta"] } });
    assert.deepEqual([kal.body.data.done, kal.body.data.failed, kal.body.data.skipped], [1, 0, 1]);

    assert.equal((await call("PUT", "/api/matka/markets/times", { cookie: owner, body: { slug: "gali", times: { betCloseTime: "25:00" } } })).status, 400);
    assert.equal((await call("PUT", "/api/matka/markets/times", { cookie: owner, body: { slug: "gali", times: {} } })).status, 400);
    const times = await call("PUT", "/api/matka/markets/times", { cookie: owner, body: { slug: "gali", clients: ["alpha", "beta"], times: { betCloseTime: "22:30", openCloseTime: "12:00" } } });
    assert.equal(times.body.data.done, 2, JSON.stringify(times.body));
    assert.equal(panels.beta.markets[0].times.betCloseTime, "22:30");
    assert.equal(panels.beta.markets[0].times.openCloseTime, undefined, "a Delhi market gets no session times");

    const { Audit } = require("../src/models");
    const sw = await Audit.findOne({ action: "matka.market_switch" }).sort({ createdAt: 1 }).lean();
    assert.deepEqual(sw.detail.clients.sort(), ["alpha", "beta", "gamma"]);
    assert.ok(await Audit.exists({ action: "matka.market_times" }));
  });

  test("roles: a viewer sees the console but can't act; support (no bulk runs) can't either", async () => {
    await call("POST", "/api/users", { cookie: owner, body: { name: "View", email: "view@x.test", role: "viewer", password: "viewer-password" } });
    await call("POST", "/api/users", { cookie: owner, body: { name: "Help", email: "help@x.test", role: "support", password: "support-password" } });
    for (const cookie of [await signIn("view@x.test", "viewer-password"), await signIn("help@x.test", "support-password")]) {
      assert.equal((await call("GET", `/api/matka/markets?date=${DAY}`, { cookie })).status, 200);
      assert.equal((await call("GET", `/api/matka/book?slug=gali&date=${DAY}`, { cookie })).status, 200);
      const calls = panels.beta.calls.length;
      assert.equal((await call("POST", "/api/matka/results/preview", { cookie, body: { slug: "gali", date: DAY, value: "47" } })).status, 403);
      assert.equal((await call("POST", "/api/matka/results/declare", { cookie, body: { slug: "gali", date: DAY, value: "47", confirm: "47" } })).status, 403);
      assert.equal((await call("PUT", "/api/matka/markets/switch", { cookie, body: { slug: "gali", on: true } })).status, 403);
      assert.equal((await call("PUT", "/api/matka/markets/times", { cookie, body: { slug: "gali", times: { betCloseTime: "22:00" } } })).status, 403);
      assert.equal(panels.beta.calls.length, calls, "nothing reached a panel");
    }
  });
});
