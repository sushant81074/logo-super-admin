const crypto = require("crypto");

const { decrypt, encrypt } = require("./crypto");

// The encrypted channel between the control panel's pages and this server,
// the same design as the client panels' (updated-backend/src/core/secure-channel.js).
//
// At sign-in the browser sends an ECDH P-256 public key (`client_key`); the
// server answers with its own and both derive the same AES-256-GCM key
// (HKDF-SHA256, salted with the session's id). The key never travels; the
// server keeps it on the session, itself sealed under MASTER_KEY.
//
// Every signed-in request carries an envelope "v1.<iv>.<ciphertext>" (the JSON
// body's `enc`, or the `x-enc` header for GET/DELETE) sealing
// { t: time, n: one-time number, m: method, p: path from "/api/", b: { body, query } }.
// Envelopes that are stale (over 30s), replayed, aimed at another method or
// path, or forged are refused, and every JSON reply goes back as `{ enc }`
// sealed to the request's number.
const VERSION = "v1";
const INFO = Buffer.from("sa-channel-v1");
const MAX_SKEW_MS = 30_000;

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");
const fromB64url = (text) => Buffer.from(String(text), "base64url");

const seal = (key, plaintext, aad = "") => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `${VERSION}.${b64url(iv)}.${b64url(body)}`;
};

const open = (key, envelope, aad = "") => {
  const [version, ivText, bodyText] = String(envelope).split(".");
  if (version !== VERSION || !ivText || !bodyText) throw new Error("Bad envelope");
  const iv = fromB64url(ivText);
  const body = fromB64url(bodyText);
  if (iv.length !== 12 || body.length < 16) throw new Error("Bad envelope");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(body.subarray(body.length - 16));
  return Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]).toString("utf8");
};

const deriveKey = (secret, sid) => Buffer.from(crypto.hkdfSync("sha256", secret, Buffer.from(sid), INFO, 32));

/**
 * The server's half of a sign-in's key exchange: `{ key, serverKey }`, or
 * null when `clientKey` is not a P-256 public key (raw, base64url).
 */
const exchange = (clientKey, sid) => {
  const ecdh = crypto.createECDH("prime256v1");
  const serverKey = ecdh.generateKeys();
  try {
    const point = fromB64url(clientKey ?? "");
    if (point.length !== 65 || point[0] !== 4) return null;
    return { key: deriveKey(ecdh.computeSecret(point), sid), serverKey: b64url(serverKey) };
  } catch {
    return null;
  }
};

/** How a session stores its key (sealed under MASTER_KEY), and back. */
const storeKey = (key) => encrypt(key.toString("base64"));
// Keys never change, so each is unsealed once.
const keys = new Map();
const keyOf = (session) => {
  if (!session?.channel_key) return null;
  const id = String(session._id);
  if (!keys.has(id)) {
    if (keys.size >= 5000) keys.delete(keys.keys().next().value);
    keys.set(id, Buffer.from(decrypt(session.channel_key), "base64"));
  }
  return keys.get(id);
};

// One-time numbers seen in the last minute.
const seen = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [nonce, expires] of seen) if (expires < now) seen.delete(nonce);
}, 10_000).unref();

/** The request's path from "/api/" on (nginx may serve the panel under a prefix such as /control/). */
const apiPath = (req) => {
  const path = req.originalUrl.split("?")[0];
  const at = path.indexOf("/api/");
  return at === -1 ? path : path.slice(at);
};

/**
 * Opens a request's envelope: `{ body, query, nonce }`. Throws an Error
 * whose message says why it was refused.
 */
const openRequest = (key, sessionId, req) => {
  const envelope = req.headers["x-enc"] ?? req.body?.enc;
  if (!envelope) throw new Error("This request must be encrypted. Reload the page.");
  let message;
  try {
    message = JSON.parse(open(key, envelope, req.method));
  } catch {
    throw new Error("The request could not be verified.");
  }
  const { t, n, m, p, b } = message;
  if (m !== req.method || p !== apiPath(req)) throw new Error("The request could not be verified.");
  if (!(Math.abs(Date.now() - Number(t)) <= MAX_SKEW_MS)) throw new Error("The request has expired. Check this computer's clock and try again.");
  const nonceKey = `${sessionId}:${n}`;
  if (typeof n !== "string" || n.length < 16 || seen.has(nonceKey)) throw new Error("The request was already used.");
  seen.set(nonceKey, Date.now() + 2 * MAX_SKEW_MS);
  // Like Express's own: strings (or lists of strings) only.
  const query = {};
  for (const [name, value] of Object.entries(b?.query && typeof b.query === "object" ? b.query : {})) {
    if (name === "__proto__" || value == null) continue;
    query[name] = Array.isArray(value) ? value.map(String) : String(value);
  }
  return { body: b?.body ?? null, query, nonce: n };
};

// Downloads the browser fetches by itself (a link, an <img>) can't carry an
// envelope; they are not JSON either, so there is nothing to seal.
const PLAIN_GETS = [/^\/api\/players\/export\.csv$/, /^\/api\/clients\/[^/]+\/panel\/(?!api\/v1\/)/, /^\/api\/clients\/[^/]+\/panel\/api\/v1\/(uploads|brand|common\/brand)\//];
const plainAllowed = (req) => req.method === "GET" && !req.headers["x-enc"] && PLAIN_GETS.some((re) => re.test(apiPath(req)));

const refuse = (res, status, message, code) => res.status(status).json({ status: false, message, code, server_time: Date.now() });

/**
 * Opens the envelope of a signed-in request and seals its JSON reply.
 * Returns false (having answered) when the request is refused. Safe to call
 * more than once per request.
 */
const useChannel = (req, res, session) => {
  if (req.channel !== undefined) return true;
  const key = keyOf(session);
  // Signed in before the channel existed (or with a page that has no key): sign in again.
  if (!key) {
    refuse(res, 401, "Please sign in again.", "CHANNEL_REQUIRED");
    return false;
  }
  if (plainAllowed(req)) {
    req.channel = null;
    return true;
  }
  let opened;
  try {
    opened = openRequest(key, String(session._id), req);
  } catch (error) {
    refuse(res, 400, error.message, "BAD_ENVELOPE");
    return false;
  }
  req.body = opened.body ?? {};
  // What the client panels are sent: exactly the body that was sealed.
  req.rawBody = Buffer.from(JSON.stringify(req.body));
  req.query = opened.query;
  req.channel = { nonce: opened.nonce };
  const json = res.json.bind(res);
  res.json = (body) => json({ enc: seal(key, JSON.stringify(body ?? null), opened.nonce) });
  return true;
};

module.exports = { exchange, storeKey, useChannel, seal, open, apiPath, MAX_SKEW_MS };
