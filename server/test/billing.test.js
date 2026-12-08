// Billing with dated deals (deals.js, billing.service.js) against small stand-in panels
// that check the control panel's signature and answer /platform/report from a fixed GGR
// per day. One panel serves its API under a path (/matka-api/v1), one can't be reached.
// Covers: the standard 70/30 deal, a deal changed mid-week (the week split at the change),
// billing dates, fees pro rata, minimums, the Monday run (once, weekly clients only), the
// 1st-of-month run, never billing the same days twice, earnings, drafts, the statement.
const assert = require("node:assert/strict");
const http = require("http");
const { after, before, describe, test } = require("node:test");

process.env.MASTER_KEY = "test-master-key-0123456789abcdef0123456789";
const { sha256, signatureFor } = require("../src/crypto");
const totp = require("../src/totp");

let control;
let mongo;
let owner;
let viewer;
const panels = {};
const ids = {};

const days = (from, to) => {
  const out = [];
  for (let d = from; d <= to; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)) out.push(d);
  return out;
};

/** A panel whose GGR is `ggr` every day; `base` is where its API lives. */
const startPanel = async (code, { ggr, base = "/api/v1" }) => {
  const state = { code, key: null, calls: [] };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const h = (n) => String(req.headers[n] ?? "");
      const expected = signatureFor(state.key ?? "-", { client: code, ts: h("x-platform-ts"), nonce: h("x-platform-nonce"), method: req.method, url: req.url, bodyHash: sha256(raw), actor: h("x-platform-actor") });
      const send = (status, body) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (h("x-platform-sig") !== expected) return send(401, { status: false, message: "Bad signature." });
      const url = new URL(req.url, "http://panel");
      state.calls.push(url.pathname + url.search);
      if (url.pathname === `${base}/platform/report`) {
        const n = days(url.searchParams.get("from"), url.searchParams.get("to")).length;
        const g = ggr * n;
        return send(200, { status: true, data: { totals: { turnover: g * 10, ggr: g, ngr: g * 0.9, bonuses: g * 0.1, deposits: g * 3, withdrawals: g * 2 } } });
      }
      if (url.pathname === `${base}/platform/info`) return send(200, { status: true, data: { state: { level: "active" }, version: "t", players: 1 } });
      send(404, { status: false, message: "Not found." });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  state.origin = `http://127.0.0.1:${server.address().port}`;
  state.stop = () => new Promise((r) => server.close(r));
  return state;
};

const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(";")[0];
const call = async (method, url, { cookie = owner, body } = {}) => {
  const res = await fetch(control.origin + url, { method, headers: { "content-type": "application/json", "x-sa": "1", ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null), res };
};
const signIn = async (email, password) => {
  const r = await call("POST", "/api/auth/login", { cookie: null, body: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cookie = cookieOf(r.res);
  if (r.body.data.two_factor?.setup_required) {
    const setup = await call("POST", "/api/auth/2fa/setup", { cookie, body: {} });
    await call("POST", "/api/auth/2fa/enable", { cookie, body: { code: totp.now(setup.body.data.secret) } });
  }
  return cookie;
};
const register = async (body) => {
  const r = await call("POST", "/api/clients", { body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (panels[body.code]) panels[body.code].key = r.body.data.platform_key;
  ids[body.code] = r.body.data.client.id;
  return r.body.data.client;
};
const invoicesOf = async (code) => (await call("GET", `/api/invoices?client=${ids[code]}`)).body.data;

// Monday 7 Dec 2026, 07:00 India time: the run for Mon 30 Nov – Sun 6 Dec.
const MONDAY_7AM = new Date("2026-12-07T01:30:00Z");

before(async () => {
  const { MongoMemoryServer } = require("mongodb-memory-server");
  mongo = await MongoMemoryServer.create();
  const mongoose = require("mongoose");
  await mongoose.connect(mongo.getUri("control-billing"));
  const { createApp } = require("../src/app");
  const server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  control = { origin: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((r) => server.close(r)) };
  const { User } = require("../src/models");
  const { hashPassword } = require("../src/auth");
  await User.create({ name: "Owner", email: "owner@x.test", role: "owner", password: await hashPassword("owner-password") });
  await User.create({ name: "Viewer", email: "viewer@x.test", role: "viewer", password: await hashPassword("viewer-password") });
  owner = await signIn("owner@x.test", "owner-password");
  viewer = await signIn("viewer@x.test", "viewer-password");

  panels.alpha = await startPanel("alpha", { ggr: 1000 });
  panels.beta = await startPanel("beta", { ggr: 2000, base: "/matka-api/v1" });
  panels.epsilon = await startPanel("epsilon", { ggr: -500 });
});

after(async () => {
  await control?.stop();
  await require("mongoose").disconnect();
  await mongo?.stop();
  for (const p of Object.values(panels)) await p.stop();
});

describe("billing with dated deals", () => {
  test("settings: the standard deal is 70 / 30, presets 70 and 65; bad values refused", async () => {
    const r = await call("GET", "/api/billing/settings");
    assert.equal(r.body.data.settings.standard_our_share, 70);
    assert.deepEqual(r.body.data.settings.share_presets, [70, 65]);
    assert.equal(r.body.data.settings.weekday, 1, "Monday");
    assert.equal((await call("PUT", "/api/billing/settings", { body: { standard_our_share: 120 } })).status, 400);
    const ok = await call("PUT", "/api/billing/settings", { body: { company: { name: "Our Co" }, payment_details: "UPI ours@bank" } });
    assert.equal(ok.body.data.settings.company.name, "Our Co");
    assert.equal((await call("PUT", "/api/billing/settings", { cookie: viewer, body: { standard_our_share: 60 } })).status, 403);
  });

  test("clients: games and matka panels, a path-hosted API, the standard deal by default", async () => {
    await register({ code: "alpha", name: "Alpha Games", product: "games", api_url: panels.alpha.origin, contract: { stage: "live", provided_on: "2026-10-20", live_on: "2026-11-01" } });
    await register({ code: "beta", name: "Beta Matka", product: "matka", api_url: panels.beta.origin, api_base: "/matka-api/v1", contract: { stage: "live", billing_from: "2026-12-02" }, term: { our_share: 65, fee: 700, per: "week" } });
    await register({ code: "gamma", name: "Gamma Matka", product: "matka", api_url: "http://127.0.0.1:9", contract: { stage: "live", billing_from: "2026-11-01" } });
    await register({ code: "delta", name: "Delta Sold", product: "games", model: "sold", api_url: "http://127.0.0.1:9", plan: { cycle: "monthly" }, contract: { stage: "live", billing_from: "2026-11-01" }, term: { fee: 3000, per: "month" } });
    await register({ code: "epsilon", name: "Epsilon", product: "games", api_url: panels.epsilon.origin, contract: { billing_from: "2026-11-01" }, term: { our_share: 70, minimum: 1000, per: "week" } });
    assert.equal((await call("POST", "/api/clients", { body: { code: "bad", name: "Bad", api_url: panels.alpha.origin, api_base: "matka api" } })).status, 400);

    const list = (await call("GET", "/api/clients")).body.data;
    const alpha = list.find((c) => c.code === "alpha");
    assert.deepEqual([alpha.deal.our_share, alpha.deal.their_share, alpha.deal.effective_from], [70, 30, "2026-11-01"], "standard deal from going live");
    assert.equal(list.find((c) => c.code === "beta").deal.our_share, 65);
    assert.equal(list.find((c) => c.code === "delta").deal.our_share, 0, "a sold panel has no share unless agreed");
    assert.equal((await call("GET", "/api/clients?product=matka")).body.data.length, 2);

    // The path-hosted panel answers through its own path, signed for it.
    const share = await call("GET", `/api/clients/${ids.beta}/share?from=2026-12-02&to=2026-12-02`);
    assert.equal(share.status, 200, JSON.stringify(share.body));
    assert.equal(share.body.data.shares.ours, 1300);
    assert.ok(panels.beta.calls.some((c) => c.startsWith("/matka-api/v1/platform/report")));
  });

  test("a client from before dated deals keeps its plan for the days before its first new deal", async () => {
    const legacy = await register({ code: "legacy", name: "Legacy", api_url: "http://127.0.0.1:9", plan: { share_percent: 18, share_basis: "ggr", monthly_fee: 10000 } });
    assert.equal(legacy.deal?.our_share ?? (await call("GET", `/api/clients/${ids.legacy}`)).body.data.deal.our_share, 18);
    await call("POST", `/api/clients/${ids.legacy}/terms`, { body: { effective_from: "2026-12-08", our_share: 65 } });
    const terms = (await call("GET", `/api/clients/${ids.legacy}/terms`)).body.data.terms;
    assert.deepEqual(terms.map((t) => [t.effective_from, t.our_share, t.fee, t.per]), [["2000-01-01", 18, 10000, "month"], ["2026-12-08", 65, 0, "week"]]);
    await call("POST", `/api/clients/${ids.legacy}/archive`, { body: {} });
  });

  test("a deal changed mid-week: the week is split at the change", async () => {
    const r = await call("POST", `/api/clients/${ids.alpha}/terms`, { body: { effective_from: "2026-12-03", our_share: 65, note: "renegotiated" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await call("POST", `/api/clients/${ids.alpha}/terms`, { cookie: viewer, body: { effective_from: "2026-12-04", our_share: 60 } })).status, 403);
    const terms = (await call("GET", `/api/clients/${ids.alpha}/terms`)).body.data.terms;
    assert.deepEqual(terms.map((t) => [t.effective_from, t.our_share]), [["2026-11-01", 70], ["2026-12-03", 65]]);
  });

  test("the Monday run: weekly clients for the week before, once; monthly ones left for the 1st", async () => {
    const billing = require("../src/billing.service");
    const done = await billing.runClock(MONDAY_7AM);
    assert.deepEqual(done.map((d) => [d.kind, d.from, d.to]), [["weekly", "2026-11-30", "2026-12-06"]]);
    assert.equal((await billing.runClock(MONDAY_7AM)).length, 0, "not twice");
    assert.equal((await billing.runClock(new Date("2026-12-07T00:00:00Z"))).length, 0, "not before the run hour");

    const [alpha] = await invoicesOf("alpha");
    // Mon–Wed 3,000 GGR at 70% + Thu–Sun 4,000 at 65%.
    assert.equal(alpha.total, 2100 + 2600);
    assert.equal(alpha.status, "draft");
    assert.deepEqual([alpha.period.from, alpha.period.to, alpha.cycle], ["2026-11-30", "2026-12-06", "weekly"]);
    assert.deepEqual(alpha.shares.segments.map((s) => [s.from, s.to, s.our_share, s.ours, s.theirs]), [["2026-11-30", "2026-12-02", 70, 2100, 900], ["2026-12-03", "2026-12-06", 65, 2600, 1400]]);

    const [beta] = await invoicesOf("beta");
    // Billed from Wednesday: 5 days of 2,000 GGR at 65%, and 5/7 of the 700 weekly fee.
    assert.deepEqual([beta.period.from, beta.total], ["2026-12-02", 6500 + 500]);
    assert.equal(beta.shares.theirs, 3500);

    assert.equal((await invoicesOf("gamma")).length, 0, "unreachable: no invoice");
    assert.equal((await invoicesOf("delta")).length, 0, "monthly client");
    const [run] = (await call("GET", "/api/billing/runs")).body.data;
    assert.equal(run.failed[0].code, "gamma");

    // The same days by hand: skipped.
    const again = await call("POST", "/api/invoices/generate", { body: { week: "2026-11-30" } });
    assert.ok(again.body.data.skipped.some((s) => s.code === "alpha" && /Already invoiced/.test(s.reason)));
    assert.ok(!again.body.data.created.length && !again.body.data.skipped.some((s) => s.code === "delta"), "a week by hand leaves monthly clients alone");
    // A deal can't change days already invoiced.
    assert.equal((await call("POST", `/api/clients/${ids.alpha}/terms`, { body: { effective_from: "2026-12-05", our_share: 60 } })).status, 400);
  });

  test("the 1st of the month: monthly clients for the month before, even when the panel is down if no share is due", async () => {
    const billing = require("../src/billing.service");
    const done = await billing.runClock(new Date("2026-12-01T02:00:00Z"));
    assert.deepEqual(done.map((d) => [d.kind, d.from, d.to]), [["monthly", "2026-11-01", "2026-11-30"]]);
    const [delta] = await invoicesOf("delta");
    assert.deepEqual([delta.month, delta.total, delta.cycle], ["2026-11", 3000, "monthly"]);
  });

  test("a loss-making week: no share, the minimum is topped up", async () => {
    const [inv] = await invoicesOf("epsilon");
    assert.equal(inv.total, 1000);
    assert.equal(inv.shares.ours, 0);
    assert.equal(inv.shares.segments[0].earned, -3500);
  });

  test("days partly billed: the next invoice starts after them", async () => {
    // Alpha is billed to 6 Dec; asked for 1–13 Dec it gets 7–13 Dec (7 days at 65%).
    const r = await call("POST", "/api/invoices/generate", { body: { from: "2026-12-01", to: "2026-12-13", clients: ["alpha"] } });
    const [inv] = r.body.data.created;
    assert.deepEqual([inv.period.from, inv.period.to, inv.total], ["2026-12-07", "2026-12-13", 4550]);
    await call("POST", `/api/invoices/${inv.id}/void`, { body: { reason: "test" } });
  });

  test("drafts: edited with a credit, issued together; earnings, statement and the printed copy", async () => {
    const [beta] = await invoicesOf("beta");
    const edited = await call("PATCH", `/api/invoices/${beta.id}`, { body: { lines: [...beta.lines, { label: "Launch discount", amount: -500 }] } });
    assert.equal(edited.body.data.total, 6500);
    const issued = await call("POST", "/api/invoices/issue-drafts", { body: {} });
    assert.equal(issued.body.data.issued, 4);
    assert.equal((await call("PATCH", `/api/invoices/${beta.id}`, { body: { note: "x" } })).status, 400, "issued: fixed");

    const earn = (await call("GET", "/api/billing/earnings?from=2026-11-30&to=2026-12-06", { cookie: viewer })).body.data;
    assert.equal(earn.totals.ours, 2100 + 2600 + 6500);
    assert.equal(earn.totals.theirs, 900 + 1400 + 3500);
    assert.equal(earn.by_product.matka.ours, 6500);
    assert.equal((await call("GET", "/api/billing/earnings?from=2026-11-30&to=2026-12-06&product=matka")).body.data.rows.length, 1);

    const alpha = (await invoicesOf("alpha")).find((i) => i.status === "issued");
    await call("POST", "/api/payments", { body: { client: ids.alpha, invoice: alpha.id, amount: 1000, reference: "UTR9" } });
    const st = (await call("GET", `/api/clients/${ids.alpha}/statement`)).body.data;
    assert.equal(st.balance, 3700);
    assert.deepEqual(st.rows.map((r) => r.kind), ["invoice", "payment"]);

    const printed = (await call("GET", `/api/invoices/${alpha.id}`)).body.data;
    assert.equal(printed.from.company.name, "Our Co");
    assert.equal(printed.client.code, "alpha");
    assert.equal(printed.payments.length, 1);
  });
});
