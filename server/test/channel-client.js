// A test browser for the encrypted channel (src/channel.js): signs in with a
// key exchange, seals every signed-in request and opens every reply, so the
// tests read plain JSON just as the pages do.
const crypto = require("crypto");

// Loaded when first used: src/config reads the environment the tests set up in before().
const channel = () => require("../src/channel");

const INFO = Buffer.from("sa-channel-v1");
const keys = new Map(); // cookie -> AES key
const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(";")[0];

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
};

/**
 * fetch() as a page of the control panel would: `{ status, body, res }`.
 * `plain` sends the request as is (to test refusals).
 */
const channelFetch = async (origin, method, url, { cookie, body, headers = {}, plain = false } = {}) => {
  const [path, search = ""] = url.split("?");
  const signIn = /^\/api\/auth\/login(\/code)?$/.test(path);
  const key = cookie ? keys.get(cookie) : null;
  let payload = body;
  let target = url;
  let nonce = null;
  let ecdh = null;
  const sent = { ...headers, ...(cookie ? { cookie } : {}) };
  if (signIn && !plain && body && typeof body === "object") {
    ecdh = crypto.createECDH("prime256v1");
    payload = { ...body, client_key: ecdh.generateKeys().toString("base64url") };
  } else if (key && !plain) {
    nonce = crypto.randomBytes(18).toString("base64url");
    const query = {};
    for (const [name, value] of new URLSearchParams(search)) query[name] = value;
    const envelope = channel().seal(key, JSON.stringify({ t: Date.now(), n: nonce, m: method, p: path, b: { body: body ?? null, query } }), method);
    target = path;
    if (method === "GET" || method === "DELETE") {
      sent["x-enc"] = envelope;
      payload = undefined;
    } else payload = { enc: envelope };
  }
  const res = await fetch(origin + target, {
    method,
    headers: { "content-type": "application/json", ...sent },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await res.text();
  let json = parse(text);
  if (nonce && json?.enc) json = JSON.parse(channel().open(key, json.enc, nonce));
  if (ecdh && json?.channel) {
    const secret = ecdh.computeSecret(Buffer.from(json.channel.server_key, "base64url"));
    keys.set(cookieOf(res), Buffer.from(crypto.hkdfSync("sha256", secret, Buffer.from(json.channel.sid), INFO, 32)));
  }
  return { status: res.status, body: json, res, sealed: Boolean(nonce) };
};

module.exports = { channelFetch, cookieOf };
