// End to end: the control panel against a real client panel (updated-backend
// beside this folder, on its own in-memory database): registering a client,
// health, the switch (one client and in bulk), reports, the admin-panel
// proxy, roles, billing with the overdue rule, and payment reopening.
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");
const { after, before, describe, test } = require("node:test");

const BACKEND = path.resolve(__dirname, "../../../updated-backend");
const PANEL_CODE = "acme";

let panelApp; // updated-backend's test harness
let control; // { origin, stop }
let owner; // cookie
let mongoCtl;

const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(";")[0];

const call = async (method, url, { cookie, body, header = true } = {}) => {
  const res = await fetch(control.origin + url, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...(header ? { "x-sa": "1" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json, res };
};

const signIn = async (email, password) => {
  const r = await call("POST", "/api/auth/login", { body: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return cookieOf(r.res);
};

before(async () => {
  // The client panel: updated-backend's own test harness (it stubs Redis and SMS).
  process.env.PLATFORM_CLIENT_CODE = PANEL_CODE;
  process.env.PLATFORM_KEY = "pending";
  const { startApp } = require(path.join(BACKEND, "test/helpers"));
  panelApp = await startApp();

  // The control panel, on a second in-memory database (its own mongoose connection).
  const { MongoMemoryServer } = require("mongodb-memory-server");
  mongoCtl = await MongoMemoryServer.create();
  process.env.MASTER_KEY = "test-master-key-0123456789abcdef0123456789";
  const ctlMongoose = require("mongoose");
  // The two apps share no modules (separate node_modules), so their mongoose instances are separate too.
  assert.notEqual(ctlMongoose, require(path.join(BACKEND, "node_modules/mongoose")), "separate mongoose");
  await ctlMongoose.connect(mongoCtl.getUri("control"));
  const { createApp } = require("../src/app");
  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, resolve));
  control = { origin: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((r) => server.close(r)) };

  const { User } = require("../src/models");
  const { hashPassword } = require("../src/auth");
  await User.create({ name: "Owner", email: "owner@x.test", role: "owner", password: await hashPassword("owner-password") });
  owner = await signIn("owner@x.test", "owner-password");
});

after(async () => {
  await control?.stop();
  await require("mongoose").disconnect();
  await mongoCtl?.stop();
  await panelApp?.stop();
});

let client; // the registered client
const panelConfig = () => require(path.join(BACKEND, "src/config/env")).platform;

describe("control panel", () => {
  test("sign-in: wrong password refused, changes need the x-sa header", async () => {
    assert.equal((await call("POST", "/api/auth/login", { body: { email: "owner@x.test", password: "nope" } })).status, 400);
    assert.equal((await call("GET", "/api/clients")).status, 401);
    assert.equal((await call("POST", "/api/clients", { cookie: owner, body: {}, header: false })).status, 403);
  });

  test("registering a client gives its key once; the panel then answers", async () => {
    const bad = await call("POST", "/api/clients", { cookie: owner, body: { code: PANEL_CODE, name: "Acme", api_url: `${panelApp.origin}/api` } });
    assert.equal(bad.status, 400, "api_url with a path");
    const r = await call("POST", "/api/clients", { cookie: owner, body: { code: PANEL_CODE, name: "Acme", api_url: panelApp.origin, model: "white_label", plan: { share_percent: 25, monthly_fee: 1000, due_days: 0, grace_days: 0, overdue_action: "admin_locked" } } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.data.env, /PLATFORM_KEY=/);
    assert.equal(r.body.data.client.key_enc, undefined, "the key never leaves encrypted or not");
    client = r.body.data.client;
    // The panel's .env gets the key.
    panelConfig().key = r.body.data.platform_key;

    const check = await call("POST", `/api/clients/${client.id}/check`, { cookie: owner, body: {} });
    assert.equal(check.status, 200, JSON.stringify(check.body));
    assert.equal(check.body.data.status.reachable, true);
    assert.equal(check.body.data.status.level, "active");
    const list = await call("GET", "/api/clients", { cookie: owner });
    assert.equal(list.body.data[0].status.reachable, true);
  });

  test("the switch: lock and suspend one client, then reopen", async () => {
    const admin = await panelApp.makeAdmin();
    const { token } = await panelApp.makeUser(100);
    assert.equal((await call("PUT", `/api/clients/${client.id}/state`, { cookie: owner, body: { level: "admin_locked" } })).status, 400, "a reason is required");
    let r = await call("PUT", `/api/clients/${client.id}/state`, { cookie: owner, body: { level: "admin_locked", reason: "Testing" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok([401, 423].includes((await panelApp.api("GET", "/admin/fetch-dashboard-count", { token: admin })).status));
    assert.equal((await panelApp.api("GET", "/game-switch", { token })).status, 200);

    r = await call("PUT", `/api/clients/${client.id}/state`, { cookie: owner, body: { level: "suspended", reason: "Testing", message: "Closed" } });
    assert.equal(r.status, 200);
    assert.equal((await panelApp.api("GET", "/game-switch", { token })).status, 503);

    r = await call("POST", "/api/bulk/state", { cookie: owner, body: { clients: "all", level: "active" } });
    assert.equal(r.body.data.done, 1, JSON.stringify(r.body));
    assert.equal((await panelApp.api("GET", "/game-switch", { token })).status, 200);
  });

  test("the client's admin panel through the proxy (admin tools only)", async () => {
    const { user } = await panelApp.makeUser(250);
    const list = await call("GET", `/api/clients/${client.id}/panel/api/v1/admin/fetch-user-list?page=1&limit=50`, { cookie: owner });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const ban = await call("POST", `/api/clients/${client.id}/panel/api/v1/admin/players/${user._id}/ban`, { cookie: owner, body: { reason: "From the control panel" } });
    assert.equal(ban.status, 200, JSON.stringify(ban.body));
    assert.equal((await panelApp.model("user.model").findById(user._id)).status, false);
    // The panel's log names the person.
    const logs = await call("GET", `/api/clients/${client.id}/logs`, { cookie: owner });
    assert.ok(logs.body.data.panel.some((row) => row.actor === "owner@x.test" && row.detail.path.endsWith("/ban")));
    assert.equal((await call("PUT", `/api/clients/${client.id}/panel/api/v1/platform/state`, { cookie: owner, body: { level: "suspended" } })).status, 403);
    assert.notEqual((await call("GET", `/api/clients/${client.id}/panel/api/v1/user/get-profile`, { cookie: owner })).status, 200);
  });

  test("roles: a viewer reads, never changes", async () => {
    await call("POST", "/api/users", { cookie: owner, body: { name: "View", email: "view@x.test", role: "viewer", password: "viewer-password" } });
    const viewer = await signIn("view@x.test", "viewer-password");
    assert.equal((await call("GET", `/api/clients/${client.id}/panel/api/v1/admin/fetch-dashboard-count`, { cookie: viewer })).status, 200);
    assert.equal((await call("POST", `/api/clients/${client.id}/panel/api/v1/admin/fund-bonus`, { cookie: viewer, body: {} })).status, 403);
    assert.equal((await call("PUT", `/api/clients/${client.id}/state`, { cookie: viewer, body: { level: "suspended", reason: "x" } })).status, 403);
    assert.equal((await call("GET", "/api/users", { cookie: viewer })).status, 403);
  });

  test("reports: one client and all clients added up", async () => {
    const wallet = require(path.join(BACKEND, "src/services/wallet.service"));
    const { user } = await panelApp.makeUser(1000);
    await wallet.debit(user._id, 400, "bet_amount", { game: "jetx" });
    await wallet.credit(user._id, 100, "winning_amount", true, { game: "jetx" });
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const one = await call("GET", `/api/clients/${client.id}/report?from=${day}&to=${day}`, { cookie: owner });
    assert.equal(one.status, 200, JSON.stringify(one.body));
    assert.equal(one.body.data.totals.ggr, 300);
    const all = await call("GET", `/api/reports/overview?from=${day}&to=${day}&fresh=1`, { cookie: owner });
    assert.equal(all.body.data.totals.ggr, 300);
    assert.equal(all.body.data.totals.our_share, 75, "25% of GGR");
    assert.equal(all.body.data.errors.length, 0);
  });

  test("bulk game switch reaches every panel", async () => {
    const matrix = await call("GET", "/api/bulk/game-switches", { cookie: owner });
    assert.ok(matrix.body.data.games.some((g) => g.key === "jetx"));
    const off = await call("PUT", "/api/bulk/game-switch", { cookie: owner, body: { clients: "all", game: "jetx", on: false, reason: "Provider maintenance" } });
    assert.equal(off.body.data.done, 1, JSON.stringify(off.body));
    const { token } = await panelApp.makeUser(10);
    assert.equal((await panelApp.api("GET", "/game-switch", { token })).body.data.jetx, false);
    await call("PUT", "/api/bulk/game-switch", { cookie: owner, body: { clients: "all", game: "jetx", on: true } });
  });

  test("billing: invoice the month, overdue locks the panel, payment reopens it", async () => {
    const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date());
    const gen = await call("POST", "/api/invoices/generate", { cookie: owner, body: { month } });
    assert.equal(gen.status, 200, JSON.stringify(gen.body));
    const [invoice] = gen.body.data.created;
    assert.equal(invoice.total, 75 + 1000, "share of GGR plus the platform fee");
    assert.equal((await call("POST", "/api/invoices/generate", { cookie: owner, body: { month } })).body.data.skipped.length, 1, "once per month");

    await call("POST", `/api/invoices/${invoice.id}/issue`, { cookie: owner, body: {} });
    // due_days 0 and grace 0: overdue a moment later.
    const { Invoice } = require("../src/models");
    await Invoice.updateOne({ _id: invoice.id }, { $set: { due_at: new Date(Date.now() - 1000) } });
    const preview = await call("GET", "/api/billing/enforce", { cookie: owner });
    assert.equal(preview.body.data.length, 1);
    const run = await call("POST", "/api/billing/enforce", { cookie: owner, body: {} });
    assert.equal(run.body.data[0].ok, true, JSON.stringify(run.body));
    const admin = await panelApp.makeAdmin();
    assert.ok([401, 423].includes((await panelApp.api("GET", "/admin/fetch-dashboard-count", { token: admin })).status), "client admins locked out");
    assert.equal((await call("GET", "/api/billing/enforce", { cookie: owner })).body.data.length, 0, "not locked twice");

    const part = await call("POST", "/api/payments", { cookie: owner, body: { client: client.id, invoice: invoice.id, amount: 500, reference: "UTR1" } });
    assert.equal(part.status, 201);
    assert.equal((await call("GET", `/api/clients/${client.id}`, { cookie: owner })).body.data.status.level, "admin_locked", "still locked while part is owed");
    const rest = await call("POST", "/api/payments", { cookie: owner, body: { client: client.id, invoice: invoice.id, amount: 575, reference: "UTR2" } });
    assert.match(rest.body.message, /reopened/);
    const summary = await call("GET", "/api/billing/summary", { cookie: owner });
    assert.deepEqual([summary.body.data.totals.due, summary.body.data.totals.paid], [0, 1075]);
    const admin2 = await panelApp.makeAdmin();
    assert.equal((await panelApp.api("GET", "/admin/fetch-dashboard-count", { token: admin2 })).status, 200, "client admins back in");
  });

  test("a rotated key is refused by the panel until it is updated there", async () => {
    const r = await call("POST", `/api/clients/${client.id}/rotate-key`, { cookie: owner, body: {} });
    const check = await call("POST", `/api/clients/${client.id}/check`, { cookie: owner, body: {} });
    assert.equal(check.body.data.status.reachable, false);
    panelConfig().key = r.body.data.platform_key;
    assert.equal((await call("POST", `/api/clients/${client.id}/check`, { cookie: owner, body: {} })).body.data.status.reachable, true);
    const audit = await call("GET", "/api/audit", { cookie: owner });
    for (const action of ["client.create", "client.state", "panel.call", "billing.payment", "client.rotate_key"]) assert.ok(audit.body.data.some((row) => row.action === action), action);
  });
});
