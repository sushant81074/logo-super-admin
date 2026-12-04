// The virtual cricket console (routes/virtual.js) against a stand-in odds-collector that
// checks each signature as odds-collector/backend/src/routes/virtual.ts does (HMAC of
// ts, method, path and body hash; 60 seconds; once). Covers reads, changes with the
// person's name carried along, the odds-collector's refusals relayed, bad ids, and roles.
const assert = require("node:assert/strict");
const crypto = require("crypto");
const http = require("http");
const { after, before, describe, test } = require("node:test");

const KEY = "test-virtual-control-key-0123456789";
// Before anything loads the control panel's config.
process.env.MASTER_KEY = "test-master-key-0123456789abcdef0123456789";
process.env.ODDS_COLLECTOR_CONTROL_KEY = KEY;
const totp = require("../src/totp");

const MATCH = "7d4c2f9e-1b3a-4c5d-8e6f-0a1b2c3d4e5f";
let control;
let mongo;
let owner;
let oc;

// ---- A stand-in odds-collector ----

const startOddsCollector = async () => {
  const state = { calls: [], actors: [], seen: new Set() };
  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const ts = Number(req.headers["x-oc-ts"]);
      const digest = crypto.createHash("sha256").update(raw).digest("hex");
      const want = crypto.createHmac("sha256", KEY).update(`${ts}\n${req.method}\n${req.url}\n${digest}`).digest("hex");
      const sig = String(req.headers["x-oc-sig"] ?? "");
      if (Math.abs(Date.now() - ts) > 60_000 || sig !== want) return send(res, 401, { error: "Bad signature", code: "UNAUTHORIZED" });
      if (state.seen.has(sig)) return send(res, 401, { error: "Signature already used", code: "UNAUTHORIZED" });
      state.seen.add(sig);
      state.actors.push(req.headers["x-oc-actor"]);
      state.calls.push(`${req.method} ${req.url}`);
      const body = raw ? JSON.parse(raw) : {};
      if (req.method === "GET" && req.url === "/api/virtual") return send(res, 200, { running: true, leader: true, live: 5, upcoming: 3, matches: [{ matchId: MATCH, name: "A vs B" }], teams: [], settings: { minLive: 5 } });
      if (req.method === "GET" && req.url === `/api/virtual/matches/${MATCH}`) return send(res, 200, { matchId: MATCH, planVersion: 1 });
      if (req.method === "POST" && req.url === `/api/virtual/matches/${MATCH}/result`) {
        if (body.winner === "away") return send(res, 409, { error: "Locked: the last 5 overs of the chase can't be changed", code: "CONFLICT" });
        return send(res, 200, { matchId: MATCH, planVersion: 2, winner: body.winner });
      }
      if (req.method === "POST" && req.url === `/api/virtual/matches/${MATCH}/preview`) return send(res, 200, { plan: { winner: body.winner }, markets: [], got: body });
      if (req.method === "POST" && req.url === `/api/virtual/matches/${MATCH}/over`) return send(res, 200, { matchId: MATCH, planVersion: 3, got: body });
      if (req.method === "POST" && req.url === "/api/virtual/matches") return send(res, 200, { matchId: MATCH, got: body });
      if (req.method === "POST" && req.url === `/api/virtual/matches/${MATCH}/cancel`) return send(res, 200, { ok: true });
      if (req.method === "PUT" && req.url === "/api/virtual/settings") return send(res, 200, { running: body.running ?? true, settings: body.settings ?? {} });
      return send(res, 404, { error: "Not found", code: "NOT_FOUND" });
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
    const on = await call("POST", "/api/auth/2fa/enable", { cookie, body: { code: totp.now(setup.body.data.secret) } });
    assert.equal(on.status, 200, JSON.stringify(on.body));
  }
  return cookie;
};

before(async () => {
  oc = await startOddsCollector();
  process.env.ODDS_COLLECTOR_URL = oc.origin;
  const { MongoMemoryServer } = require("mongodb-memory-server");
  mongo = await MongoMemoryServer.create();
  const mongoose = require("mongoose");
  await mongoose.connect(mongo.getUri("control-virtual"));
  const { createApp } = require("../src/app");
  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  control = { origin: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((r) => server.close(r)) };
  const { User } = require("../src/models");
  const { hashPassword } = require("../src/auth");
  await User.create({ name: "Owner", email: "owner@x.test", role: "owner", password: await hashPassword("owner-password") });
  owner = await signIn("owner@x.test", "owner-password");
});

after(async () => {
  await control?.stop();
  await require("mongoose").disconnect();
  await mongo?.stop();
  await oc?.stop();
});

describe("virtual cricket console", () => {
  test("reads: the overview and one match, signed, with the person's name", async () => {
    const r = await call("GET", "/api/virtual", { cookie: owner });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.live, 5);
    assert.equal(r.body.data.matches[0].matchId, MATCH);
    const m = await call("GET", `/api/virtual/matches/${MATCH}`, { cookie: owner });
    assert.equal(m.body.data.planVersion, 1);
    assert.ok(oc.actors.every((a) => a === "owner@x.test"));
  });

  test("changes reach the odds-collector with only the fields it takes, and are recorded", async () => {
    const before_ = oc.calls.length;
    const r = await call("POST", `/api/virtual/matches/${MATCH}/result`, { cookie: owner, body: { winner: "home", marginRuns: 12, firstInningsTotal: "", junk: 1 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.planVersion, 2);
    const o = await call("POST", `/api/virtual/matches/${MATCH}/over`, { cookie: owner, body: { innings: 2, over: 3, balls: "4 6 W 1 wd 6 0" } });
    assert.deepEqual(o.body.data.got, { innings: 2, over: 3, balls: "4 6 W 1 wd 6 0" });
    const c = await call("POST", "/api/virtual/matches", { cookie: owner, body: { format: "T20", startInMin: 15, result: { winner: "away" } } });
    assert.equal(c.body.data.got.format, "T20");
    assert.equal((await call("PUT", "/api/virtual/settings", { cookie: owner, body: { running: false } })).body.data.running, false);
    assert.equal((await call("POST", `/api/virtual/matches/${MATCH}/cancel`, { cookie: owner, body: {} })).status, 200);
    assert.equal(oc.calls.length, before_ + 5);
    const { Audit } = require("../src/models");
    await new Promise((r_) => setTimeout(r_, 50));
    const actions = (await Audit.find({ action: /^virtual\./ }).lean()).map((a) => a.action).sort();
    assert.deepEqual(actions, ["virtual.cancel", "virtual.create", "virtual.over", "virtual.result", "virtual.settings"]);
  });

  test("the odds-collector's refusal comes back as it said it; bad ids never leave", async () => {
    const r = await call("POST", `/api/virtual/matches/${MATCH}/result`, { cookie: owner, body: { winner: "away" } });
    assert.equal(r.status, 409);
    assert.match(r.body.message, /Locked/);
    const calls = oc.calls.length;
    assert.equal((await call("GET", "/api/virtual/matches/..%2F..%2Fsettings", { cookie: owner })).status, 400);
    assert.equal((await call("POST", "/api/virtual/matches/not-a-match/over", { cookie: owner, body: {} })).status, 400);
    assert.equal(oc.calls.length, calls);
  });

  test("roles: a viewer and support see the matches but can't change them", async () => {
    await call("POST", "/api/users", { cookie: owner, body: { name: "View", email: "view@x.test", role: "viewer", password: "viewer-password" } });
    await call("POST", "/api/users", { cookie: owner, body: { name: "Help", email: "help@x.test", role: "support", password: "support-password" } });
    for (const cookie of [await signIn("view@x.test", "viewer-password"), await signIn("help@x.test", "support-password")]) {
      assert.equal((await call("GET", "/api/virtual", { cookie })).status, 200);
      const calls = oc.calls.length;
      assert.equal((await call("POST", `/api/virtual/matches/${MATCH}/result`, { cookie, body: { winner: "home" } })).status, 403);
      assert.equal((await call("PUT", "/api/virtual/settings", { cookie, body: { running: false } })).status, 403);
      assert.equal(oc.calls.length, calls, "nothing reached the odds-collector");
    }
    assert.equal((await call("GET", "/api/virtual")).status, 401);
  });

  test("a result preview is read-only: a viewer may ask, only the result fields go, nothing is recorded", async () => {
    const { Audit } = require("../src/models");
    const before_ = await Audit.countDocuments({ action: /^virtual\./ });
    const cookie = await signIn("view@x.test", "viewer-password");
    const r = await call("POST", `/api/virtual/matches/${MATCH}/preview`, { cookie, body: { winner: "away", marginWickets: 3, junk: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.got, { winner: "away", marginWickets: 3 });
    assert.equal(oc.calls.at(-1), `POST /api/virtual/matches/${MATCH}/preview`);
    assert.equal((await call("POST", "/api/virtual/matches/nope/preview", { cookie, body: {} })).status, 400);
    await new Promise((r_) => setTimeout(r_, 50));
    assert.equal(await Audit.countDocuments({ action: /^virtual\./ }), before_);
  });
});
