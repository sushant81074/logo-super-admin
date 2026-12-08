const { Audit, Client } = require("./models");
const { encrypt, newPlatformKey } = require("./crypto");
const panel = require("./panel");

// The levels a panel can be put at (see updated-backend/src/core/platform.js).
const LEVELS = ["active", "admin_locked", "suspended"];
const CODE = /^[a-z0-9][a-z0-9-]{1,30}$/;

/** The API origin a panel is reached at, or an error message. */
const checkApiUrl = (value) => {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return { error: "api_url must be a URL such as https://api.client.com" };
  }
  if (!["http:", "https:"].includes(url.protocol)) return { error: "api_url must start with https:// (or http:// on a private network)." };
  if (url.pathname !== "/" || url.search || url.hash) return { error: "api_url must be just the origin (no path): give its API path separately." };
  return { url: url.origin };
};

/** The API's path on the panel's host: /api/v1, or another like /matka-api/v1. */
const checkApiBase = (value) => {
  const base = String(value ?? "").trim().replace(/\/+$/, "") || "/api/v1";
  if (!/^(\/[A-Za-z0-9._-]+)+$/.test(base)) return { error: "API path must look like /api/v1 (letters, digits, dots, dashes; no query)." };
  return { base };
};

/** Every client that is not archived (or the listed ids / codes). */
const pick = async (which) => {
  if (which === "all" || which === undefined) return Client.find({ archived: false }).sort({ name: 1 });
  const list = (Array.isArray(which) ? which : [which]).map(String);
  const ids = list.filter((v) => /^[a-f0-9]{24}$/.test(v));
  return Client.find({ archived: false, $or: [{ _id: { $in: ids } }, { code: { $in: list } }] }).sort({ name: 1 });
};

const fresh = () => {
  const key = newPlatformKey();
  return { key, key_enc: encrypt(key) };
};

/** What goes in the client panel's .env to connect it. */
const envFor = (code, key) => `PLATFORM_CLIENT_CODE=${code}\nPLATFORM_KEY=${key}`;

/**
 * Puts a panel at `level` and records it. Returns the panel's answer
 * (`{ ok, error, state }`); the client's status is updated when it worked.
 */
const setLevel = async (client, { level, reason = "", message = "", actor, auditIp = null, source = "manual" }) => {
  const r = await panel.call(client, { method: "PUT", path: "/api/v1/platform/state", body: { level, reason, message }, actor });
  if (r.ok) {
    const state = r.data.data;
    await Client.updateOne({ _id: client._id }, { $set: { "status.level": state.level, "status.message": state.message ?? "", "status.reachable": true, "status.checked_at": new Date() } });
  }
  await Audit.create({ actor, action: "client.state", client: client._id, detail: { level, reason, source, ok: r.ok, error: r.error ?? null }, ip: auditIp }).catch(() => {});
  return { ok: r.ok, error: r.error, state: r.ok ? r.data.data : null };
};

const view = (c, extra = {}) => {
  const o = c.toObject ? c.toObject() : c;
  const { key_enc, __v, ...rest } = o;
  return { ...rest, id: String(o._id), ...extra };
};

module.exports = { LEVELS, CODE, checkApiUrl, checkApiBase, pick, fresh, envFor, setLevel, view };
