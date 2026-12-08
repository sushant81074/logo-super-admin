const crypto = require("crypto");

const { Client } = require("./models");
const { decrypt, sha256, signatureFor } = require("./crypto");

// Talking to a client's panel: every request is signed with that client's
// own key (see updated-backend/src/core/platform.js), so a panel only ever
// obeys this control panel, and a key taken from one panel opens no other.

const API = "/api/v1";

/**
 * The path a panel serves `path` at: callers always speak /api/v1/...; a panel whose API
 * is under another path on its host (client.api_base, e.g. /matka-api/v1) gets that.
 * The signature covers this real path, which is what the panel sees.
 */
const pathFor = (client, path) => {
  const base = client.api_base || API;
  return base !== API && (path === API || path.startsWith(`${API}/`) || path.startsWith(`${API}?`)) ? base + path.slice(API.length) : path;
};

/**
 * Sends one signed request to a client's panel. `path` is the API path with
 * its query (e.g. "/api/v1/platform/info"). Never throws: returns
 * `{ ok, status, data, error, ms }` (status 0 when the panel can't be reached).
 */
const call = async (client, { method = "GET", path: asked, body, raw, actor = "system", timeoutMs = 15000 }) => {
  const started = Date.now();
  const path = pathFor(client, asked);
  let key;
  try {
    key = decrypt(client.key_enc);
  } catch {
    return { ok: false, status: 0, error: "This client's key can't be read (MASTER_KEY changed?).", ms: 0 };
  }
  const text = raw !== undefined ? raw : body === undefined ? "" : JSON.stringify(body);
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(16).toString("hex");
  const who = encodeURIComponent(String(actor).slice(0, 120));
  const sig = signatureFor(key, { client: client.code, ts, nonce, method, url: path, bodyHash: sha256(text), actor: who });
  try {
    const res = await fetch(client.api_url + path, {
      method,
      headers: {
        "content-type": "application/json",
        "x-platform-client": client.code,
        "x-platform-ts": ts,
        "x-platform-nonce": nonce,
        "x-platform-actor": who,
        "x-platform-sig": sig,
      },
      body: text && method !== "GET" && method !== "HEAD" ? text : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const type = res.headers.get("content-type") ?? "";
    const data = type.includes("json") ? await res.json().catch(() => null) : await res.text();
    // Games panels answer { status: false, message }; matka panels { success: false, error: { message } }.
    const ok = res.ok && !(data && typeof data === "object" && (data.status === false || data.success === false));
    return { ok, status: res.status, data, error: ok ? null : messageOf(data, res.status), ms: Date.now() - started };
  } catch (error) {
    const reason = error.name === "TimeoutError" ? "The panel didn't answer in time." : `Can't reach the panel (${error.cause?.code ?? error.message}).`;
    return { ok: false, status: 0, data: null, error: reason, ms: Date.now() - started };
  }
};

const messageOf = (data, status) => {
  if (data && typeof data === "object") {
    const text = data.message ?? data.error?.message ?? (typeof data.error === "string" ? data.error : null);
    if (text) return text;
  }
  return `The panel answered ${status}.`;
};

/** Asks a panel how it is and keeps the answer on the client. */
const check = async (client, actor = "health check") => {
  const r = await call(client, { path: "/api/v1/platform/info", actor, timeoutMs: 8000 });
  const before = client.status?.toObject?.() ?? client.status ?? {};
  const status = r.ok
    ? {
        reachable: true,
        level: r.data.data.state.level,
        message: r.data.data.state.message ?? "",
        version: r.data.data.version ?? "",
        players: r.data.data.players ?? null,
        latency_ms: r.ms,
        error: "",
        checked_at: new Date(),
        db: r.data.data.db !== false,
        traffic_15m: r.data.data.traffic_15m ?? null,
        down_since: null,
      }
    : { ...before, reachable: false, latency_ms: null, error: r.error, checked_at: new Date(), down_since: before.reachable === false && before.down_since ? before.down_since : new Date() };
  await Client.updateOne({ _id: client._id }, { $set: { status } });
  return { ...r, status, info: r.ok ? r.data.data : null };
};

/** Runs `task(client)` for many clients at once (at most `limit` at a time). */
const forEachClient = async (clients, task, limit = 8) => {
  const results = new Array(clients.length);
  let next = 0;
  const worker = async () => {
    while (next < clients.length) {
      const i = next++;
      results[i] = await task(clients[i]).catch((error) => ({ ok: false, error: error.message }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, clients.length) }, worker));
  return results;
};

/**
 * The status to answer with when a panel refused a call: its own 4xx, except
 * 401 (the panel refused our signature; passed on, it would sign the operator
 * out of the control panel), and 502 for anything else.
 */
const relayStatus = (status) => (status >= 400 && status < 500 && status !== 401 ? status : 502);

module.exports = { call, check, forEachClient, relayStatus, pathFor };
