// The virtual cricket book (routes/sports.js): forwarded to the sportsbook's provider API with
// the provider key, for anyone who can read panels; ids checked before anything leaves.
const assert = require("node:assert/strict");
const http = require("http");
const { after, before, describe, test } = require("node:test");

const PROVIDER_KEY = "test-provider-key-0123456789abcdef01234567";
process.env.MASTER_KEY = "test-master-key-0123456789abcdef0123456789";
process.env.SPORTSBOOK_PROVIDER_KEY = PROVIDER_KEY;
const totp = require("../src/totp");

const MATCH = "7d4c2f9e-1b3a-4c5d-8e6f-0a1b2c3d4e5f";
const OTHER = "0b9a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
let control;
let mongo;
let owner;
let sb;

// ---- A stand-in sportsbook ----

const BOOK = {
  fixture: { id: "f-1", ref: MATCH, name: "A v B" },
  totals: { open_bets: 3, stakes: 300, liability: 300, worst_case: -440, best_case: 200, currencies: ["INR"] },
  tenants: [{ tenant_id: "demo-one", open_bets: 3 }],
  markets: [{ ref: "mo", kind: "RUNNERS", selections: [{ ref: "home", house_if_wins: -440 }, { ref: "away", house_if_wins: 200 }], line: null }],
};

const startSportsbook = async () => {
  const state = { calls: [] };
  const server = http.createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers["x-provider-key"] !== PROVIDER_KEY) return send(401, { status: false, code: "UNAUTHORIZED", message: "Provider key required." });
    state.calls.push(req.url);
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/provider/vcricket/book") {
      if (url.searchParams.get("ref") === MATCH || url.searchParams.get("fixture_id") === OTHER) return send(200, { status: true, data: BOOK });
      return send(404, { status: false, code: "NOT_FOUND", message: "No virtual match with that id on the sportsbook." });
    }
    if (url.pathname === "/provider/vcricket/books") return send(200, { status: true, data: { books: url.searchParams.get("refs").split(",").filter((r) => r === MATCH).map((ref) => ({ ref, ...BOOK.totals })) } });
    send(404, { status: false, code: "NOT_FOUND", message: "Not found" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  state.origin = `http://127.0.0.1:${server.address().port}`;
  state.stop = () => new Promise((r) => server.close(r));
  return state;
};

// ---- The control panel ----

const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(";")[0];
const call = async (method, url, { cookie, body } = {}) => {
  const res = await fetch(control.origin + url, { method, headers: { "content-type": "application/json", "x-sa": "1", ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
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
  sb = await startSportsbook();
  process.env.SPORTSBOOK_URL = sb.origin;
  const { MongoMemoryServer } = require("mongodb-memory-server");
  mongo = await MongoMemoryServer.create();
  const mongoose = require("mongoose");
  await mongoose.connect(mongo.getUri("control-vcricket-book"));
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
  await sb?.stop();
});

describe("virtual cricket book", () => {
  test("one match's book, by the odds-collector's match id or the fixture id", async () => {
    const r = await call("GET", `/api/sports/vcricket/book?ref=${MATCH}`, { cookie: owner });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data, BOOK);
    assert.equal((await call("GET", `/api/sports/vcricket/book?fixture_id=${OTHER}`, { cookie: owner })).body.data.totals.worst_case, -440);
    assert.deepEqual(sb.calls.slice(-2), [`/provider/vcricket/book?ref=${MATCH}`, `/provider/vcricket/book?fixture_id=${OTHER}`]);
  });

  test("the totals of several matches; unknown ones left out", async () => {
    const r = await call("GET", `/api/sports/vcricket/books?refs=${MATCH},${OTHER}`, { cookie: owner });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.books.map((b) => b.ref), [MATCH]);
    assert.deepEqual((await call("GET", "/api/sports/vcricket/books?refs=", { cookie: owner })).body.data.books, []);
  });

  test("the sportsbook's refusal comes back; bad ids never leave", async () => {
    const r = await call("GET", `/api/sports/vcricket/book?ref=${OTHER}`, { cookie: owner });
    assert.equal(r.status, 404);
    assert.match(r.body.message, /No virtual match/);
    const calls = sb.calls.length;
    for (const q of ["", "?ref=../tenants", `?ref=${MATCH}&fixture_id=${OTHER}`, "?fixture_id=x"]) assert.equal((await call("GET", `/api/sports/vcricket/book${q}`, { cookie: owner })).status, 400, q);
    assert.equal((await call("GET", "/api/sports/vcricket/books?refs=a,b", { cookie: owner })).status, 400);
    assert.equal(sb.calls.length, calls, "nothing reached the sportsbook");
  });

  test("roles: a viewer and support can read the book; signed out can't", async () => {
    await call("POST", "/api/users", { cookie: owner, body: { name: "View", email: "view@x.test", role: "viewer", password: "viewer-password" } });
    await call("POST", "/api/users", { cookie: owner, body: { name: "Help", email: "help@x.test", role: "support", password: "support-password" } });
    for (const cookie of [await signIn("view@x.test", "viewer-password"), await signIn("help@x.test", "support-password")]) {
      assert.equal((await call("GET", `/api/sports/vcricket/book?ref=${MATCH}`, { cookie })).status, 200);
    }
    assert.equal((await call("GET", `/api/sports/vcricket/book?ref=${MATCH}`)).status, 401);
  });
});
