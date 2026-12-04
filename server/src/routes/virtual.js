const crypto = require("crypto");
const express = require("express");

const config = require("../config");
const { allow, audit } = require("../auth");
const { relayStatus } = require("../panel");

// Virtual cricket, run from here: the odds-collector's director plays every virtual match
// to a plan decided in advance; this console reads the matches and changes results, overs,
// exact balls and the director's settings until a match locks.
//
// Every call to the odds-collector (backend/src/routes/virtual.ts) is signed with the
// shared key: x-oc-sig = hex HMAC-SHA256(key, ts \n METHOD \n path \n sha256(body)),
// good for 60 seconds and once. x-oc-actor names the person (its audit log keeps it).

const router = express.Router();
const oc = config.oddsCollector;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = "/api/virtual";

const sign = (ts, method, path, body) => {
  const digest = crypto.createHash("sha256").update(body).digest("hex");
  return crypto.createHmac("sha256", oc.controlKey).update(`${ts}\n${method}\n${path}\n${digest}`).digest("hex");
};

/** One signed call. Returns { ok, status, data, message }. */
const call = async (req, method, path, body) => {
  const target = `${BASE}${path}`;
  const raw = body === undefined ? "" : JSON.stringify(body);
  const ts = Date.now();
  try {
    const res = await fetch(`${oc.url}${target}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-oc-ts": String(ts),
        "x-oc-sig": sign(ts, method, target, raw),
        "x-oc-actor": String(req.user?.email ?? "super admin"),
      },
      body: raw || undefined,
      signal: AbortSignal.timeout(20000),
    });
    const json = await res.json().catch(() => null);
    // The odds-collector answers the data itself, or { error: "why", code } when refused.
    const message = (typeof json?.error === "string" ? json.error : json?.error?.message) ?? `The odds-collector answered ${res.status}.`;
    return { ok: res.ok, status: res.status, data: json, message };
  } catch (error) {
    return { ok: false, status: 0, message: `Can't reach the odds-collector (${error.cause?.code ?? error.message}).` };
  }
};

const pass = (res, r) => (r.ok ? res.json({ status: true, data: r.data }) : res.status(r.status === 0 ? 502 : relayStatus(r.status)).json({ status: false, message: r.message }));

router.use("/virtual", (req, res, next) =>
  oc.url && oc.controlKey ? next() : res.status(503).json({ status: false, message: "Virtual cricket isn't set up here (ODDS_COLLECTOR_URL and ODDS_COLLECTOR_CONTROL_KEY in the server's .env)." }),
);
router.param("id", (req, res, next, id) => (UUID.test(id) ? next() : res.status(400).json({ status: false, message: "Unknown match." })));

// Changes need the same as other cross-client operations (matka): operate and bulk runs.
const operate = allow("panel.operate", "bulk.run");

router.get("/virtual", allow("panel.read"), async (req, res) => pass(res, await call(req, "GET", "")));
router.get("/virtual/matches/:id", allow("panel.read"), async (req, res) => pass(res, await call(req, "GET", `/matches/${req.params.id}`)));

/** Forwards a change and records it here too (what, which match, refused or not). */
const change = (action, method, path, pick) => async (req, res) => {
  const body = pick(req.body ?? {});
  const r = await call(req, method, path(req), body);
  audit(req, action, { detail: { match: req.params.id ?? r.data?.matchId ?? null, ...body, ...(r.ok ? {} : { refused: r.message }) } });
  pass(res, r);
};

const only = (keys) => (body) => Object.fromEntries(keys.filter((k) => body[k] !== undefined && body[k] !== "" && body[k] !== null).map((k) => [k, body[k]]));
const RESULT = ["winner", "toss", "firstInningsTotal", "marginRuns", "marginWickets"];

router.post("/virtual/matches", operate, change("virtual.create", "POST", () => "/matches", only(["format", "homeTeamId", "awayTeamId", "startInMin", "result"])));
router.post("/virtual/matches/:id/result", operate, change("virtual.result", "POST", (req) => `/matches/${req.params.id}/result`, only(RESULT)));
// What a result change would plan, without making it: read-only, so anyone who can see the page may ask.
router.post("/virtual/matches/:id/preview", allow("panel.read"), async (req, res) => pass(res, await call(req, "POST", `/matches/${req.params.id}/preview`, only(RESULT)(req.body ?? {}))));
router.post("/virtual/matches/:id/over", operate, change("virtual.over", "POST", (req) => `/matches/${req.params.id}/over`, only(["innings", "over", "runs", "wickets", "wides", "noBalls", "balls"])));
router.post("/virtual/matches/:id/cancel", operate, change("virtual.cancel", "POST", (req) => `/matches/${req.params.id}/cancel`, (b) => ({ reason: String(b.reason ?? "Called off from the control panel").slice(0, 200) })));
router.put("/virtual/settings", operate, change("virtual.settings", "PUT", () => "/settings", only(["running", "settings"])));

module.exports = router;
