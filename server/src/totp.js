const crypto = require("crypto");

// Time-based one-time codes (RFC 6238, the scheme every authenticator app uses):
// HMAC-SHA1 over a 30-second counter, 6 digits. Secrets are 20 random bytes in
// base32 (what the apps expect when the QR code is scanned or the key typed in).

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_S = 30;
const DIGITS = 6;
// One step either side, for a phone clock a little off.
const WINDOW = 1;

const toBase32 = (buffer) => {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
};

const fromBase32 = (text) => {
  const clean = String(text).toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of clean) {
    value = (value << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
};

const newSecret = () => toBase32(crypto.randomBytes(20));

/** The code for a counter step (HOTP, RFC 4226). */
const codeAt = (secret, step) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 15;
  const number = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(number).padStart(DIGITS, "0");
};

const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_S);

/** The current code (for tests and scripts). */
const now = (secret, ms = Date.now()) => codeAt(secret, stepAt(ms));

/**
 * Checks `code` against the steps around now. Returns the matching step, or
 * null. A step at or before `lastStep` is refused, so a code can be used once.
 */
const verify = (secret, code, { lastStep = -1, ms = Date.now() } = {}) => {
  const given = String(code ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(given)) return null;
  const current = stepAt(ms);
  for (let step = current - WINDOW; step <= current + WINDOW; step += 1) {
    if (step <= lastStep) continue;
    const expected = codeAt(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given))) return step;
  }
  return null;
};

/** The URL authenticator apps read from the QR code. */
const otpauthUrl = ({ secret, account, issuer }) =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_S}`;

/** Ten one-time recovery codes, like "k4f9-2mqx-8wzr". */
const newRecoveryCodes = (count = 10) =>
  Array.from({ length: count }, () => {
    const raw = crypto.randomBytes(9).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "x").slice(0, 12);
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
  });

const normaliseRecovery = (code) => String(code ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

module.exports = { newSecret, codeAt, now, verify, otpauthUrl, newRecoveryCodes, normaliseRecovery, toBase32, fromBase32 };
