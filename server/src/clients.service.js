const { Audit, Client, HOSTNAME, SITE_KEY } = require("./models");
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

const MAX_SITES = 20;
// A site's name: short plain text (letters, digits, spaces and a little punctuation).
const SITE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .,'&()+_-]{0,59}$/u;

/** A site's domain as a bare host: https://www.Site.club/ → www.site.club. */
const hostOf = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");

/**
 * A multi-panel client's player sites, from a list of { key, name, domain } or the panel's
 * SITES text ("key:domain:Name,..."). Returns { sites } (empty for a single-site client) or { error }.
 */
const checkSites = (value) => {
  if (value === null || value === undefined || value === "") return { sites: [] };
  const list = typeof value === "string"
    ? value.split(",").map((pair) => pair.trim()).filter(Boolean).map((pair) => {
        const [key, domain, ...name] = pair.split(":");
        return { key, domain, name: name.join(":") };
      })
    : value;
  if (!Array.isArray(list)) return { error: "sites must be a list of { key, name, domain }." };
  if (list.length > MAX_SITES) return { error: `At most ${MAX_SITES} sites.` };
  const sites = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") return { error: "Each site needs a key, a name and a domain." };
    const key = String(raw.key ?? "").trim().toLowerCase();
    const domain = hostOf(raw.domain);
    const name = String(raw.name ?? "").trim().replace(/\s+/g, " ") || domain;
    if (!SITE_KEY.test(key)) return { error: `Site key "${key}": 2-30 lowercase letters, digits or dashes (as in the panel's SITES).` };
    if (!HOSTNAME.test(domain)) return { error: `Site ${key}: the domain must be a host name such as site.com (no path or port).` };
    if (!SITE_NAME.test(name)) return { error: `Site ${key}: the name must be 1-60 letters, digits, spaces or simple punctuation.` };
    if (sites.some((s) => s.key === key)) return { error: `Site key ${key} is listed twice.` };
    if (sites.some((s) => s.domain === domain)) return { error: `The domain ${domain} is listed twice.` };
    sites.push({ key, name, domain });
  }
  return { sites };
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

module.exports = { LEVELS, CODE, checkApiUrl, checkApiBase, checkSites, pick, fresh, envFor, setLevel, view };
