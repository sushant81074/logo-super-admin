const bcrypt = require("bcryptjs");

const config = require("./config");
const { randomToken, sha256 } = require("./crypto");
const { exchange, storeKey, useChannel } = require("./channel");
const { Audit, Session, User } = require("./models");

// Sign-ins: a random token in an httpOnly, same-site cookie (only its hash is
// stored). Changes must also carry the `x-sa` header, which no other site
// can make a browser send, so a page elsewhere can't act with the cookie.
const COOKIE = "sa_sid";

// What each role may do. The owner may do everything.
const PERMISSIONS = {
  admin: ["clients.read", "clients.manage", "state.change", "billing.read", "billing.manage", "panel.read", "panel.operate", "bulk.run", "reports.read", "audit.read"],
  finance: ["clients.read", "state.change", "billing.read", "billing.manage", "panel.read", "reports.read", "audit.read"],
  support: ["clients.read", "panel.read", "panel.operate", "reports.read"],
  viewer: ["clients.read", "panel.read", "reports.read", "billing.read"],
};
// Owner only: people, client keys, archiving clients.
const OWNER_ONLY = ["users.manage", "clients.keys", "clients.archive"];
const ALL = [...new Set([...Object.values(PERMISSIONS).flat(), ...OWNER_ONLY])];

const permissionsOf = (role) => (role === "owner" ? ALL : PERMISSIONS[role] ?? []);
const can = (user, permission) => permissionsOf(user?.role).includes(permission);

const cookieOptions = () => ({ httpOnly: true, sameSite: "strict", secure: config.isProduction, path: "/" });

/** True when this person's role must use two-step sign-in. */
const needsTwoFactor = (user) => config.twoFactorRoles.includes(user?.role);

/**
 * Starts a sign-in with the page's half of the key exchange (`client_key`).
 * Returns what the page needs to finish it (`{ sid, server_key, server_time }`),
 * or null when it sent no usable key (nothing is started then).
 */
const startSession = async (req, res, user, { setupOnly = false } = {}) => {
  const token = randomToken();
  const session = new Session({ hash: sha256(token), user: user._id, ip: req.ip, user_agent: req.headers["user-agent"], setup_only: setupOnly, expires_at: new Date(Date.now() + config.sessionHours * 3600 * 1000) });
  const sid = String(session._id);
  const channel = exchange(req.body?.client_key, sid);
  if (!channel) return null;
  session.channel_key = storeKey(channel.key);
  await session.save();
  res.cookie(COOKIE, token, { ...cookieOptions(), maxAge: config.sessionHours * 3600 * 1000 });
  return { sid, server_key: channel.serverKey, server_time: Date.now() };
};

const endSession = async (req, res) => {
  const token = req.cookies?.[COOKIE];
  if (token) await Session.deleteOne({ hash: sha256(token) });
  res.clearCookie(COOKIE, cookieOptions());
};

const refuse = (res, status, message, code) => res.status(status).json({ status: false, message, ...(code ? { code } : {}) });

// What a session that must first set up two-step sign-in may reach.
const SETUP_PATHS = new Set(["/auth/me", "/auth/logout", "/auth/2fa/setup", "/auth/2fa/enable"]);

/** Requires a signed-in, enabled user; sets req.user. Sign-ins slide (renewed at most every 10 minutes). */
const requireUser = async (req, res, next) => {
  const token = req.cookies?.[COOKIE];
  if (!token) return refuse(res, 401, "Please sign in.");
  const session = await Session.findOne({ hash: sha256(token), expires_at: { $gt: new Date() } });
  if (!session) return refuse(res, 401, "Your sign-in has ended. Please sign in again.");
  const user = await User.findById(session.user).lean();
  if (!user || user.disabled) return refuse(res, 401, "Your account is not active.");
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-sa"] !== "1") return refuse(res, 403, "Missing request header.");
  // A role that needs two-step sign-in, without it set up: only the setup is open.
  // Decided by the account, not the session, so sessions from before it was required are covered.
  const setupOnly = needsTwoFactor(user) && !user.totp_enc;
  if (setupOnly && !SETUP_PATHS.has(req.path)) return refuse(res, 403, "Set up two-step sign-in first.", "TWO_FACTOR_SETUP_REQUIRED");
  if (Date.now() - session.updatedAt.getTime() > 10 * 60 * 1000) {
    session.expires_at = new Date(Date.now() + config.sessionHours * 3600 * 1000);
    await session.save();
  }
  req.user = { id: String(user._id), name: user.name, email: user.email, role: user.role };
  req.session = session;
  req.twoFactor = { enabled: Boolean(user.totp_enc), required: needsTwoFactor(user), setup_required: setupOnly };
  // Opens the request's envelope and seals the reply (src/channel.js).
  if (!useChannel(req, res, session)) return;
  next();
};

/** Requires every listed permission. */
const allow = (...needed) => (req, res, next) => {
  const missing = needed.filter((p) => !can(req.user, p));
  if (missing.length) return refuse(res, 403, "Your role can't do that.");
  next();
};

/** Records what a person did (never throws). */
const audit = (req, action, { client = null, detail = {} } = {}) =>
  Audit.create({ actor: req.user?.email ?? "system", action, client, detail, ip: req?.ip }).catch((error) => console.error("Audit failed:", error.message));

const hashPassword = (password) => bcrypt.hash(password, 10);
const checkPassword = (password, hash) => bcrypt.compare(String(password), hash);

module.exports = { COOKIE, PERMISSIONS, permissionsOf, can, needsTwoFactor, startSession, endSession, requireUser, allow, audit, hashPassword, checkPassword };
