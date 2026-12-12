// Multi-panel clients: one backend and one admin panel serving several player sites (the
// panel's SITES env). The control panel keeps the sites on the client (checked: keys, host
// names, short names), takes them when a client is added or edited, and link-panel.js stores
// them from --sites in both of its modes.
const assert = require("node:assert/strict");
const { execFile } = require("child_process");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { after, before, describe, test } = require("node:test");

process.env.MASTER_KEY = "test-master-key-0123456789abcdef0123456789";
const totp = require("../src/totp");
const svc = require("../src/clients.service");

const SITES = "parrimatch:parrimatch.club:Parrimatch,reddyanna:reddyanna77.club:ReddyAnna77,faiirplay:faiirplay.club:Fairplay";

let control;
let mongo;
let uri;
let owner;
let tmp;

const { channelFetch, cookieOf } = require("./channel-client");
const call = (method, url, { cookie = owner, body } = {}) => channelFetch(control.origin, method, url, { cookie, body, headers: { "x-sa": "1" } });

/** Runs scripts/link-panel.js against the test database; resolves { code, stdout, stderr }. */
const linkPanel = (args, stdin) =>
  new Promise((resolve) => {
    const child = execFile(process.execPath, [path.join(__dirname, "../scripts/link-panel.js"), ...args], { cwd: tmp, env: { ...process.env, MONGO_URL: uri } }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr }),
    );
    child.stdin.end(stdin ?? "");
  });

before(async () => {
  const { MongoMemoryServer } = require("mongodb-memory-server");
  mongo = await MongoMemoryServer.create();
  uri = mongo.getUri("control-sites");
  const mongoose = require("mongoose");
  await mongoose.connect(uri);
  const { createApp } = require("../src/app");
  const server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  control = { origin: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((r) => server.close(r)) };
  const { User } = require("../src/models");
  const { hashPassword } = require("../src/auth");
  await User.create({ name: "Owner", email: "owner@x.test", role: "owner", password: await hashPassword("owner-password") });
  const r = await call("POST", "/api/auth/login", { cookie: null, body: { email: "owner@x.test", password: "owner-password" } });
  owner = cookieOf(r.res);
  const setup = await call("POST", "/api/auth/2fa/setup", { body: {} });
  await call("POST", "/api/auth/2fa/enable", { body: { code: totp.now(setup.body.data.secret) } });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sites-test-"));
});

after(async () => {
  await control?.stop();
  await require("mongoose").disconnect();
  await mongo?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

describe("multi-panel clients", () => {
  test("checkSites: the panel's SITES text or a list; keys, domains and names checked", () => {
    assert.deepEqual(svc.checkSites(SITES).sites, [
      { key: "parrimatch", name: "Parrimatch", domain: "parrimatch.club" },
      { key: "reddyanna", name: "ReddyAnna77", domain: "reddyanna77.club" },
      { key: "faiirplay", name: "Fairplay", domain: "faiirplay.club" },
    ]);
    assert.deepEqual(svc.checkSites(undefined).sites, []);
    assert.deepEqual(svc.checkSites("").sites, []);
    assert.deepEqual(svc.checkSites([]).sites, []);
    // A pasted URL becomes its host; a missing name is the domain.
    assert.deepEqual(svc.checkSites([{ key: "One", domain: "https://WWW.One.Club/", name: "" }]).sites, [{ key: "one", name: "www.one.club", domain: "www.one.club" }]);
    for (const bad of [
      [{ key: "x", domain: "a.club", name: "A" }],
      [{ key: "has space", domain: "a.club", name: "A" }],
      [{ key: "ok", domain: "a.club/path", name: "A" }],
      [{ key: "ok", domain: "a.club:8080", name: "A" }],
      [{ key: "ok", domain: "localhost", name: "A" }],
      [{ key: "ok", domain: "a.club", name: "<script>" }],
      [{ key: "ok", domain: "a.club", name: "x".repeat(61) }],
      [{ key: "ok", domain: "a.club", name: "A" }, { key: "ok", domain: "b.club", name: "B" }],
      [{ key: "ok", domain: "a.club", name: "A" }, { key: "ok2", domain: "a.club", name: "B" }],
      "nope",
      { key: "ok" },
      [null],
    ]) assert.ok(svc.checkSites(bad).error, JSON.stringify(bad));
  });

  test("added and edited with sites; returned in the list and on the client", async () => {
    const bad = await call("POST", "/api/clients", { body: { code: "multi", name: "Multi", api_url: "http://127.0.0.1:9", sites: [{ key: "a", domain: "x.club", name: "X" }] } });
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
    const r = await call("POST", "/api/clients", { body: { code: "multi", name: "Multi", api_url: "http://127.0.0.1:9", domains: { admin: "https://admin.multi.club" }, sites: svc.checkSites(SITES).sites } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.client.sites.map((s) => s.key), ["parrimatch", "reddyanna", "faiirplay"]);
    const id = r.body.data.client.id;

    const single = await call("POST", "/api/clients", { body: { code: "single", name: "Single", api_url: "http://127.0.0.1:10" } });
    assert.deepEqual(single.body.data.client.sites, [], "a single-site client has none");

    const list = (await call("GET", "/api/clients")).body.data;
    assert.equal(list.find((c) => c.code === "multi").sites.length, 3);
    assert.deepEqual(list.find((c) => c.code === "single").sites, []);

    // Editing: a bad list changes nothing; a good one replaces them; leaving sites out keeps them.
    assert.equal((await call("PATCH", `/api/clients/${id}`, { body: { sites: [{ key: "ok", domain: "not a host", name: "A" }] } })).status, 400);
    assert.equal((await call("GET", `/api/clients/${id}`)).body.data.sites.length, 3);
    let p = await call("PATCH", `/api/clients/${id}`, { body: { sites: [{ key: "parrimatch", domain: "parrimatch.club", name: "Parrimatch" }, { key: "faiirplay", domain: "faiirplay.club", name: "Fair Play" }] } });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.deepEqual(p.body.data.sites.map((s) => s.name), ["Parrimatch", "Fair Play"]);
    p = await call("PATCH", `/api/clients/${id}`, { body: { notes: "two sites" } });
    assert.equal(p.body.data.sites.length, 2);
    p = await call("PATCH", `/api/clients/${id}`, { body: { sites: [] } });
    assert.deepEqual(p.body.data.sites, []);
  });

  test("players: filtered by site", async () => {
    const { Client, Player } = require("../src/models");
    const client = await Client.findOne({ code: "multi" });
    await Player.create([
      { client: client._id, panel_id: "p1", name: "On Parrimatch", site: "parrimatch" },
      { client: client._id, panel_id: "p2", name: "On Fairplay", site: "faiirplay" },
      { client: client._id, panel_id: "p3", name: "No site" },
    ]);
    const names = async (q) => (await call("GET", `/api/players?client=${client._id}&${q}`)).body.data.players.map((p) => p.name).sort();
    assert.deepEqual(await names("site=parrimatch"), ["On Parrimatch"]);
    assert.deepEqual(await names("site=none"), ["No site"]);
    assert.deepEqual(await names("site=Not%20a%20key"), ["No site", "On Fairplay", "On Parrimatch"], "a bad site filter is ignored");
    const one = (await call("GET", `/api/players?client=${client._id}&site=faiirplay`)).body.data.players[0];
    assert.equal(one.site, "faiirplay");
  });

  test("link-panel --sites: a new client (local .env mode), then an existing one (--key-stdin mode)", async () => {
    const { Client } = require("../src/models");
    const env = path.join(tmp, "panel.env");
    fs.writeFileSync(env, "PORT=5055\n");
    let r = await linkPanel(["link", "--code", "reddyanna77", "--name", "ReddyAnna77", "--api", "http://127.0.0.1:5055", "--env", env, "--admin", "https://admin.reddyanna77.club", "--sites", "bad key:x.club:X"]);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, /--sites/);
    assert.equal(await Client.exists({ code: "reddyanna77" }), null, "nothing registered on a bad --sites");

    r = await linkPanel(["link", "--code", "reddyanna77", "--name", "ReddyAnna77", "--api", "http://127.0.0.1:5055", "--env", env, "--admin", "https://admin.reddyanna77.club", "--sites", SITES]);
    assert.equal(r.code, 0, r.stderr);
    let client = await Client.findOne({ code: "reddyanna77" }).lean();
    assert.deepEqual(client.sites.map((s) => `${s.key}:${s.domain}:${s.name}`).join(","), SITES);
    assert.match(fs.readFileSync(env, "utf8"), /PLATFORM_CLIENT_CODE=reddyanna77/);
    const key = fs.readFileSync(env, "utf8").match(/PLATFORM_KEY=(.+)/)[1];
    assert.equal(r.stdout.includes(key), false, "the key is never printed");

    // Remote mode on the registered client: same key, new sites; a wrong key changes nothing.
    r = await linkPanel(["link", "--code", "reddyanna77", "--key-stdin", "yes", "--sites", "parrimatch:parrimatch.club:Parrimatch"], "w".repeat(44));
    assert.notEqual(r.code, 0);
    assert.equal((await Client.findOne({ code: "reddyanna77" }).lean()).sites.length, 3);
    r = await linkPanel(["link", "--code", "reddyanna77", "--key-stdin", "yes", "--sites", "parrimatch:parrimatch.club:Parrimatch"], key);
    assert.equal(r.code, 0, r.stderr);
    client = await Client.findOne({ code: "reddyanna77" }).lean();
    assert.deepEqual(client.sites, [{ key: "parrimatch", name: "Parrimatch", domain: "parrimatch.club" }]);

    // Remote mode, a new client.
    r = await linkPanel(["link", "--code", "faraway", "--name", "Far Away", "--api", "https://api.faraway.club", "--key-stdin", "yes", "--sites", "one:one.club:One,two:two.club:Two"], "k".repeat(44));
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual((await Client.findOne({ code: "faraway" }).lean()).sites.map((s) => s.key), ["one", "two"]);
  });
});
