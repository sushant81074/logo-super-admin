const crypto = require("crypto");

const config = require("./config");

// Client keys at rest: AES-256-GCM under MASTER_KEY ("v1.<iv>.<ciphertext+tag>").
const masterKey = () => {
  if (!config.masterKey || config.masterKey.length < 32) throw new Error("MASTER_KEY must be at least 32 characters.");
  return crypto.createHash("sha256").update(config.masterKey).digest();
};

const encrypt = (text) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey(), iv);
  const body = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
};

const decrypt = (sealed) => {
  const [version, ivText, bodyText] = String(sealed).split(".");
  if (version !== "v1") throw new Error("Unknown key format");
  const body = Buffer.from(bodyText, "base64url");
  const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(body.subarray(body.length - 16));
  return Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]).toString("utf8");
};

/** A new platform key for a client (256 random bits). */
const newPlatformKey = () => crypto.randomBytes(32).toString("base64url");

const sha256 = (data) => crypto.createHash("sha256").update(data ?? "").digest("hex");

// Must match updated-backend/src/core/platform.js.
const signatureFor = (key, { client, ts, nonce, method, url, bodyHash, actor }) =>
  crypto.createHmac("sha256", key).update(["v1", client, ts, nonce, method, url, bodyHash, actor].join("\n")).digest("hex");

const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

module.exports = { encrypt, decrypt, newPlatformKey, sha256, signatureFor, randomToken };
