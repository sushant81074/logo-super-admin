// The encrypted channel to this control panel's server (the server side is
// server/src/channel.js; the client admin panels it opens, built in control
// mode, share this key: same address, same IndexedDB store).
//
// At login the app makes an ECDH P-256 key pair and sends the public half;
// the server answers with its own and both derive the same AES-256-GCM key
// (HKDF-SHA256 salted with the session id). The key is kept in IndexedDB as
// a non-extractable CryptoKey: page scripts can use it but never read it.
// Every signed-in request is sealed with its time, a one-time number, the
// method and the exact path; replies and socket messages come back sealed.

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const INFO = encoder.encode("sa-channel-v1");
const DB_NAME = "sa-channel";
const STORE = "channel";

const toB64url = (bytes) => {
  const view = new Uint8Array(bytes);
  let text = "";
  for (let i = 0; i < view.length; i += 0x8000) text += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (text) => {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
};

// ---- Storage (IndexedDB keeps CryptoKey objects as they are) ----
const withStore = (mode, run) =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(STORE, mode);
      const result = run(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve(result?.result);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });

let current = null; // { sid, key }
let loading = null;

/** The channel session a token belongs to (its `sid` claim, unverified), or null. */
export const sessionIdOf = (token) => {
  try {
    return JSON.parse(decoder.decode(fromB64url(String(token).split(".")[1]))).sid ?? null;
  } catch {
    return null;
  }
};

/**
 * The channel for the signed-in session, or null when there is none. With
 * `sid` (the token's session) a key kept in memory for another session is
 * not used: another tab has logged in since, and its key is the stored one.
 */
export const loadChannel = async (sid) => {
  if (current && (!sid || current.sid === sid)) return current;
  loading ??= withStore("readonly", (store) => store.get("current"))
    .then((value) => {
      current = value ?? null;
      return current;
    })
    .catch(() => null)
    .finally(() => {
      loading = null;
    });
  return loading;
};

/** Drops the key kept in memory, so the next request reads the stored one. */
export const forgetChannel = () => {
  current = null;
};

export const clearChannel = async () => {
  current = null;
  try {
    await withStore("readwrite", (store) => store.delete("current"));
  } catch {
    // Nothing stored.
  }
};

// ---- Server clock (envelopes older than 30s are refused) ----
let clockOffset = 0;
export const syncClock = (serverTime) => {
  if (Number.isFinite(Number(serverTime))) clockOffset = Number(serverTime) - Date.now();
};
const now = () => Date.now() + clockOffset;

// ---- Login handshake ----
/**
 * Starts a login: returns the public key to send as `client_key` and
 * `finish(reply)`, which derives and stores the key from the server's reply.
 */
export const beginHandshake = async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const clientKey = toB64url(await crypto.subtle.exportKey("raw", pair.publicKey));
  const finish = async ({ sid, server_key: serverKey, server_time: serverTime }) => {
    const serverPublic = await crypto.subtle.importKey("raw", fromB64url(serverKey), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: serverPublic }, pair.privateKey, 256);
    const hkdf = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: encoder.encode(sid), info: INFO },
      hkdf,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    current = { sid, key };
    syncClock(serverTime);
    await withStore("readwrite", (store) => store.put(current, "current"));
  };
  return { clientKey, finish };
};

// ---- Sealing ----
const sealWith = async (key, text, aad) => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(aad) }, key, encoder.encode(text));
  return `v1.${toB64url(iv)}.${toB64url(body)}`;
};

/** Opens a sealed reply or socket message; throws if it wasn't sealed for this session. */
export const openEnvelope = async (envelope, aad) => {
  const channel = await loadChannel();
  if (!channel) throw new Error("No secure session");
  const [version, iv, body] = String(envelope).split(".");
  if (version !== "v1") throw new Error("Bad envelope");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv), additionalData: encoder.encode(aad) }, channel.key, fromB64url(body));
  return JSON.parse(decoder.decode(plain));
};

const nonce = () => toB64url(crypto.getRandomValues(new Uint8Array(18)));

// Express-style query values: strings (arrays of strings), nothing empty.
const normaliseQuery = (params) =>
  Object.fromEntries(
    Object.entries(params ?? {})
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [key, Array.isArray(value) ? value.map(String) : String(value)]),
  );

/**
 * Seals a request: `{ envelope, nonce }`. `path` is the exact URL path the
 * request goes to (no query: the query travels inside the envelope); `sid`
 * is the session of the token sent with it. Null when this device has no key
 * for that session.
 */
export const sealRequest = async ({ method, path, body, query, sid }) => {
  const channel = await loadChannel(sid);
  if (!channel || (sid && channel.sid !== sid)) return null;
  const n = nonce();
  const message = { t: now(), n, m: method, p: path, b: { body: body ?? null, query: normaliseQuery(query) } };
  return { envelope: await sealWith(channel.key, JSON.stringify(message), method), nonce: n };
};

/** Decrypts socket messages strictly in arrival order, per connection. */
export const orderedOpener = () => {
  let chain = Promise.resolve();
  return (payload, deliver) => {
    if (!payload?.enc) {
      chain = chain.then(() => deliver(payload));
      return;
    }
    chain = chain
      .then(() => openEnvelope(payload.enc, "socket"))
      .then(deliver)
      .catch(() => {});
  };
};
