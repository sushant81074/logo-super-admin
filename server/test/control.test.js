// End to end: the control panel against a real client panel (updated-backend
// beside this folder, on its own in-memory database): registering a client,
// health, the switch (one client and in bulk), reports, the admin-panel
// proxy, roles, billing with the overdue rule, and payment reopening.
const assert = require("node:assert/strict");
const totp = require("../src/totp");
const http = require("http");
const path = require("path");
const { after, before, describe, test } = require("node:test");

const BACKEND = path.resolve(__dirname, "../../../updated-backend");
const PANEL_CODE = "acme";

let panelApp; // updated-backend's test harness
let control; // { origin, stop }
let owner; // cookie
let mongoCtl;

const { channelFetch, cookieOf } = require("./channel-client");

const call = (method, url, { cookie, body, header = true } = {}) => channelFetch(control.origin, method, url, { cookie, body, headers: header ? { "x-sa": "1" } : {} });

// Authenticator secrets of the people the tests enrolled.
const secrets = new Map();

/** Signs in, setting up two-step sign-in on the way when the role needs it. */
const signIn = async (email, password) => {
  const r = await call("POST", "/api/auth/login", { body: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  if (r.body.data.two_factor === "code") {
    const done = await call("POST", "/api/auth/login/code", { body: { ticket: r.body.data.ticket, code: totp.now(secrets.get(email)) } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return cookieOf(done.res);
  }
  const cookie = cookieOf(r.res);
  if (r.body.data.two_factor.setup_required) {
    const setup = await call("POST", "/api/auth/2fa/setup", { cookie });
    secrets.set(email, setup.body.data.secret);
    const on = await call("POST", "/api/auth/2fa/enable", { cookie, body: { code: totp.now(setup.body.data.secret) } });
    assert.equal(on.status, 200, JSON.stringify(on.body));
  }
  return cookie;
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
    // The panel writes the entry once it has answered, so give it a moment.
    let logged = false;
    for (let i = 0; i < 20 && !logged; i++) {
      const logs = await call("GET", `/api/clients/${client.id}/logs`, { cookie: owner });
      logged = logs.body.data.panel.some((row) => row.actor === "owner@x.test" && row.detail?.path?.endsWith("/ban"));
      if (!logged) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(logged, "the panel's log names the person");
    assert.equal((await call("PUT", `/api/clients/${client.id}/panel/api/v1/platform/state`, { cookie: owner, body: { level: "suspended" } })).status, 403);
    assert.notEqual((await call("GET", `/api/clients/${client.id}/panel/api/v1/user/get-profile`, { cookie: owner })).status, 200);
  });

  test("two-step sign-in: required roles set it up first; codes, recovery codes, owner reset", async () => {
    const { User } = require("../src/models");
    const { hashPassword } = require("../src/auth");
    await User.create({ name: "Fin", email: "fin@x.test", role: "finance", password: await hashPassword("finance-password") });

    // Password only: a session that can do nothing but set it up.
    const first = await call("POST", "/api/auth/login", { body: { email: "fin@x.test", password: "finance-password" } });
    assert.equal(first.body.data.two_factor.setup_required, true);
    const cookie = cookieOf(first.res);
    const blocked = await call("GET", "/api/clients", { cookie });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, "TWO_FACTOR_SETUP_REQUIRED");
    const setup = await call("POST", "/api/auth/2fa/setup", { cookie });
    assert.match(setup.body.data.qr, /^data:image\/png;base64,/);
    assert.match(setup.body.data.otpauth_url, /^otpauth:\/\/totp\//);
    assert.equal((await call("POST", "/api/auth/2fa/enable", { cookie, body: { code: "000000" } })).status, 400);
    const on = await call("POST", "/api/auth/2fa/enable", { cookie, body: { code: totp.now(setup.body.data.secret) } });
    assert.equal(on.body.data.recovery_codes.length, 10);
    assert.equal((await call("GET", "/api/clients", { cookie })).status, 200);

    // Next time: password, then a code (here a recovery code, which works once).
    const again = await call("POST", "/api/auth/login", { body: { email: "fin@x.test", password: "finance-password" } });
    assert.equal(again.body.data.two_factor, "code");
    assert.equal(cookieOf(again.res), "", "no session before the code");
    assert.equal((await call("POST", "/api/auth/login/code", { body: { ticket: again.body.data.ticket, code: "123456" } })).status, 400);
    const recovery = on.body.data.recovery_codes[0];
    const done = await call("POST", "/api/auth/login/code", { body: { ticket: again.body.data.ticket, code: recovery.toUpperCase() } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.data.recovery_codes_left, 9);
    const reuse = await call("POST", "/api/auth/login", { body: { email: "fin@x.test", password: "finance-password" } });
    assert.equal((await call("POST", "/api/auth/login/code", { body: { ticket: reuse.body.data.ticket, code: recovery } })).status, 400);
    // A finance person can't turn it off.
    assert.equal((await call("POST", "/api/auth/2fa/disable", { cookie: cookieOf(done.res), body: { password: "finance-password", code: on.body.data.recovery_codes[1] } })).status, 400);

    // Lost phone: the owner resets it; their sessions end and the setup starts again.
    const fin = await User.findOne({ email: "fin@x.test" });
    assert.equal((await call("PATCH", `/api/users/${fin._id}`, { cookie: owner, body: { reset_two_factor: true } })).status, 200);
    assert.equal((await call("GET", "/api/clients", { cookie: cookieOf(done.res) })).status, 401);
    const fresh = await call("POST", "/api/auth/login", { body: { email: "fin@x.test", password: "finance-password" } });
    assert.equal(fresh.body.data.two_factor.setup_required, true);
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
  test("alerts: open when a panel fails, sent to Telegram, acknowledged, cleared when it recovers", async () => {
    const config = require("../src/config");
    const alerts = require("../src/alerts");
    const { Client } = require("../src/models");
    Object.assign(config.alerts, { downMinutes: 0, telegramToken: "test-token", telegramChat: "42" });
    // Telegram's API, stubbed: record what would be posted.
    const sent = [];
    const realFetch = global.fetch;
    global.fetch = async (url, options) => {
      if (String(url).startsWith("https://api.telegram.org/")) {
        sent.push(JSON.parse(options.body).text);
        return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
      }
      return realFetch(url, options);
    };
    try {
      const goodKey = panelConfig().key;
      panelConfig().key = "x".repeat(44);
      await call("POST", `/api/clients/${client.id}/check`, { cookie: owner, body: {} });
      let r = await call("POST", "/api/alerts/check", { cookie: owner, body: {} });
      assert.equal(r.body.data.opened, 1, JSON.stringify(r.body));
      let list = (await call("GET", "/api/alerts", { cookie: owner })).body.data;
      assert.equal(list.open.length, 1);
      assert.equal(list.open[0].kind, "down");
      assert.equal(list.open[0].severity, "critical");
      assert.deepEqual(list.channels, ["telegram"]);
      assert.equal(sent.length, 1);
      assert.match(sent[0], /Acme: Panel not answering/);

      // Still failing: no second message (no repeat before ALERT_REPEAT_HOURS), one alert only.
      await call("POST", "/api/alerts/check", { cookie: owner, body: {} });
      assert.equal(sent.length, 1);
      assert.equal((await call("GET", "/api/alerts", { cookie: owner })).body.data.open.length, 1);

      const ack = await call("POST", `/api/alerts/${list.open[0].id}/ack`, { cookie: owner, body: {} });
      assert.equal(ack.status, 200);
      assert.equal((await call("POST", `/api/alerts/${list.open[0].id}/ack`, { cookie: owner, body: {} })).status, 404, "once");

      // Back: the alert clears and says so.
      panelConfig().key = goodKey;
      await call("POST", `/api/clients/${client.id}/check`, { cookie: owner, body: {} });
      r = await call("POST", "/api/alerts/check", { cookie: owner, body: {} });
      assert.equal(r.body.data.resolved, 1);
      assert.equal(sent.length, 2);
      assert.match(sent[1], /cleared: Panel not answering/);

      // Many server errors in its recent traffic.
      await Client.updateOne({ _id: client.id }, { $set: { "status.traffic_15m": { requests: 200, errors: 40 } } });
      r = await call("POST", "/api/alerts/check", { cookie: owner, body: {} });
      list = (await call("GET", "/api/alerts", { cookie: owner })).body.data;
      assert.equal(list.open[0]?.kind, "errors", JSON.stringify(list.open));
      assert.match(list.open[0].detail, /40 of 200/);
      await Client.updateOne({ _id: client.id }, { $set: { "status.traffic_15m": { requests: 200, errors: 0 } } });
      await call("POST", "/api/alerts/check", { cookie: owner, body: {} });
      assert.equal((await call("GET", "/api/alerts", { cookie: owner })).body.data.open.length, 0);

      // The panel reports its traffic itself.
      await call("POST", `/api/clients/${client.id}/check`, { cookie: owner, body: {} });
      const stored = (await Client.findById(client.id).lean()).status;
      assert.ok(stored.traffic_15m.requests > 0, JSON.stringify(stored));
      assert.equal(stored.db, true);

      const test = await call("POST", "/api/alerts/test", { cookie: owner, body: {} });
      assert.equal(test.status, 200, JSON.stringify(test.body));
      assert.match(sent.at(-1), /Test alert/);
      void alerts;
    } finally {
      global.fetch = realFetch;
      Object.assign(config.alerts, { telegramToken: "", telegramChat: "" });
    }
  });

  test("players: our own copy, kept when the panel goes dark; bans from here and everywhere", async () => {
    const { Client, Player } = require("../src/models");
    const made = [];
    for (let i = 0; i < 3; i += 1) made.push((await panelApp.makeUser(300 + i)).user);
    // A multi-panel client's player carries the site they joined on.
    await panelApp.model("user.model").updateOne({ _id: made[0]._id }, { $set: { site: "reddyanna" } });
    let r = await call("POST", "/api/players/sync", { cookie: owner, body: { client: client.id } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.results[0].ok, true, JSON.stringify(r.body));
    assert.ok(r.body.data.results[0].read >= 3);

    const found = await call("GET", `/api/players?q=${made[0].mobile}`, { cookie: owner });
    assert.equal(found.body.data.players.length, 1, JSON.stringify(found.body));
    const copy = found.body.data.players[0];
    assert.equal(copy.client.name, "Acme");
    assert.equal(copy.balance, 300);
    assert.equal(copy.password, undefined);
    assert.equal(copy.site, "reddyanna");
    assert.equal((await Player.findOne({ panel_id: String(made[1]._id) })).site, null, "no site on a single-site player");
    assert.equal((await call("GET", `/api/players?client=${client.id}&site=reddyanna`, { cookie: owner })).body.data.players.length, 1);

    // The next read picks up what changed since (and re-reads the last couple of minutes); a balance change comes through.
    await panelApp.model("user.model").updateOne({ _id: made[1]._id }, { $inc: { wallet_balance: 50 } });
    r = await call("POST", "/api/players/sync", { cookie: owner, body: { client: client.id } });
    assert.ok(r.body.data.results[0].read >= 1, JSON.stringify(r.body));
    assert.equal((await Player.findOne({ panel_id: String(made[1]._id) })).balance, 351);

    // A read that caught up starts a little before where it stopped; one that stopped part way resumes exactly.
    const resumeAt = new Date(Date.now() + 60 * 1000);
    await panelApp.model("user.model").updateOne({ _id: made[1]._id }, { $set: { name: "Changed just now" } });
    await Client.updateOne({ _id: client.id }, { $set: { "player_sync.since": resumeAt, "player_sync.after": null, "player_sync.caught_up": true } });
    r = await call("POST", "/api/players/sync", { cookie: owner, body: { client: client.id } });
    assert.ok(r.body.data.results[0].read >= 1, "rewound");
    assert.equal((await Client.findById(client.id)).player_sync.caught_up, true);
    await Client.updateOne({ _id: client.id }, { $set: { "player_sync.since": resumeAt, "player_sync.after": "ffffffffffffffffffffffff", "player_sync.caught_up": false } });
    r = await call("POST", "/api/players/sync", { cookie: owner, body: { client: client.id } });
    assert.equal(r.body.data.results[0].read, 0, "resumed exactly, no rewind");

    // Roles that can't act on players see contact details masked (and can't export).
    await call("POST", "/api/users", { cookie: owner, body: { name: "Look", email: "look@x.test", role: "viewer", password: "viewer-password" } });
    const looker = await signIn("look@x.test", "viewer-password");
    const seen = (await call("GET", `/api/players?q=${made[0].mobile}`, { cookie: looker })).body.data.players[0];
    assert.equal(seen.mobile, `••••••${made[0].mobile.slice(-4)}`);
    assert.ok(!seen.email || seen.email.includes("•••"), seen.email);
    assert.equal(seen.extra, null);
    assert.equal((await call("GET", `/api/players/${copy.id}`, { cookie: looker })).body.data.player.mobile, seen.mobile);
    assert.equal((await call("GET", "/api/players/export.csv", { cookie: looker })).status, 403);
    assert.equal((await call("GET", `/api/players?q=${made[0].mobile}`, { cookie: owner })).body.data.players[0].mobile, made[0].mobile, "in full for owners");

    // A ban from here lands on the panel, even while it is suspended.
    await call("PUT", `/api/clients/${client.id}/state`, { cookie: owner, body: { level: "suspended", reason: "Testing", message: "Closed" } });
    r = await call("POST", `/api/players/${copy.id}/ban`, { cookie: owner, body: { reason: "Bonus abuse", hours: 48 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.status, "banned");
    assert.equal((await panelApp.model("user.model").findById(made[0]._id)).status, false);
    r = await call("POST", `/api/players/${copy.id}/unban`, { cookie: owner, body: {} });
    assert.equal(r.body.data.status, "active");
    await call("PUT", `/api/clients/${client.id}/state`, { cookie: owner, body: { level: "active", reason: "Testing" } });

    // A global ban: every panel bans the number and won't let it sign up again.
    assert.equal((await call("POST", "/api/bans", { cookie: owner, body: { kind: "mobile", value: "12", reason: "x" } })).status, 400);
    r = await call("POST", "/api/bans", { cookie: owner, body: { kind: "mobile", value: `+91 ${made[2].mobile}`, reason: "Chargeback fraud" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.results[0].ok, true, JSON.stringify(r.body));
    assert.equal(r.body.data.results[0].banned, 1);
    assert.equal((await panelApp.model("user.model").findById(made[2]._id)).status, false);
    assert.equal((await call("POST", "/api/bans", { cookie: owner, body: { kind: "mobile", value: made[2].mobile, reason: "Again" } })).status, 409);
    const refused = await panelApp.api("POST", "/auth/login-mobile", { body: { mobile: made[2].mobile, password: "password1" } });
    assert.equal(refused.body.code, "ACCOUNT_BLOCKED");
    const bans = (await call("GET", "/api/bans", { cookie: owner })).body.data.bans;
    assert.equal(bans[0].accounts, 1);
    r = await call("DELETE", `/api/bans/${bans[0].id}`, { cookie: owner });
    assert.equal(r.body.data.results[0].unbanned, 1, JSON.stringify(r.body));
    assert.equal((await panelApp.model("user.model").findById(made[2]._id)).status, true);

    // The same number on another client shows up as shared.
    const other = await Client.create({ code: "beta", name: "Beta", api_url: "http://127.0.0.1:9", key_enc: "x", archived: true });
    await Player.create({ client: other._id, panel_id: "b1", name: "Same person", mobile: made[0].mobile });
    const dupes = (await call("GET", "/api/players/duplicates", { cookie: owner })).body.data;
    assert.equal(dupes.groups.length, 1);
    assert.equal(dupes.groups[0].value, made[0].mobile);
    const detail = (await call("GET", `/api/players/${copy.id}`, { cookie: owner })).body.data;
    assert.equal(detail.others[0].client.name, "Beta");

    // The panel goes dark: its players are still all here.
    const goodKey = panelConfig().key;
    panelConfig().key = "x".repeat(44);
    let missed;
    try {
      r = await call("POST", "/api/players/sync", { cookie: owner, body: { client: client.id } });
      assert.equal(r.body.data.results[0].ok, false);
      // The panel refusing our signature (401) is a bad gateway here, not a reason to sign the operator out.
      r = await call("POST", `/api/players/${copy.id}/ban`, { cookie: owner, body: { reason: "While dark", hours: 1 } });
      assert.equal(r.status, 502, JSON.stringify(r.body));
      assert.equal((await call("GET", "/api/auth/me", { cookie: owner })).status, 200, "still signed in");
      // A global ban it can't take now: the panel's blocklist version is forgotten, so the next sync sends it.
      r = await call("POST", "/api/bans", { cookie: owner, body: { kind: "mobile", value: made[1].mobile, reason: "While the panel was dark" } });
      assert.equal(r.body.data.results.find((x) => x.client.id === client.id).ok, false);
      missed = r.body.data.ban.id;
      assert.equal((await Client.findById(client.id)).player_sync.blocklist_hash, "");
      const all = (await call("GET", `/api/players?client=${client.id}&limit=200`, { cookie: owner })).body.data;
      assert.ok(all.total >= 3);
      const summary = (await call("GET", "/api/players/summary", { cookie: owner })).body.data;
      const acme = summary.clients.find((c) => c.client.id === client.id);
      assert.ok(acme.players >= 3);
      assert.ok(acme.sync_error);
      assert.equal(summary.shared_numbers, 1);
    } finally {
      panelConfig().key = goodKey;
    }
    // Back: the next sync delivers the missed ban; removing it lifts it again.
    r = await call("POST", "/api/players/sync", { cookie: owner, body: { client: client.id } });
    assert.equal((await panelApp.model("user.model").findById(made[1]._id)).status, false, "missed ban delivered");
    r = await call("DELETE", `/api/bans/${missed}`, { cookie: owner });
    assert.equal((await panelApp.model("user.model").findById(made[1]._id)).status, true);

    // Everything as a spreadsheet; the audit trail has it all.
    const csv = await fetch(`${control.origin}/api/players/export.csv`, { headers: { cookie: owner, "x-sa": "1" } });
    assert.equal(csv.status, 200);
    assert.ok((await csv.text()).includes(made[0].mobile));
    const audit = await call("GET", "/api/audit", { cookie: owner });
    for (const action of ["players.sync", "player.ban", "player.unban", "ban.add", "ban.remove", "players.export"]) assert.ok(audit.body.data.some((row) => row.action === action), action);
  });
});
