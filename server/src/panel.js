const crypto = require("crypto");

const { Client } = require("./models");
const { decrypt, sha256, signatureFor } = require("./crypto");

// Talking to a client's panel: every request is signed with that client's
// own key (see updated-backend/src/core/platform.js), so a panel only ever
// obeys this control panel, and a key taken from one panel opens no other.

/**
 * Sends one signed request to a client's panel. `path` is the API path with
 * its query (e.g. "/api/v1/platform/info"). Never throws: returns
 * `{ ok, status, data, error, ms }` (status 0 when the panel can't be reached).
 */
const call = async (client, { method = "GET", path, body, raw, actor = "system", timeoutMs = 15000 }) => {
  const started = Date.now();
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
    const ok = res.ok && !(data && typeof data === "object" && data.status === false);
    return { ok, status: res.status, data, error: ok ? null : messageOf(data, res.status), ms: Date.now() - started };
  } catch (error) {
    const reason = error.name === "TimeoutError" ? "The panel didn't answer in time." : `Can't reach the panel (${error.cause?.code ?? error.message}).`;
    return { ok: false, status: 0, data: null, error: reason, ms: Date.now() - started };
  }
};

const messageOf = (data, status) => (data && typeof data === "object" && (data.message || data.error)) || `The panel answered ${status}.`;

/** Asks a panel how it is and keeps the answer on the client. */
const check = async (client, actor = "health check") => {
  const r = await call(client, { path: "/api/v1/platform/info", actor, timeoutMs: 8000 });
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
      }
    : { ...(client.status?.toObject?.() ?? client.status ?? {}), reachable: false, latency_ms: null, error: r.error, checked_at: new Date() };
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

module.exports = { call, check, forEachClient };
