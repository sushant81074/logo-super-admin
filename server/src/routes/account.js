const express = require("express");

const QRCode = require("qrcode");

const { exchange } = require("../channel");
const { allow, audit, checkPassword, endSession, hashPassword, needsTwoFactor, permissionsOf, requireUser, startSession } = require("../auth");
const config = require("../config");
const { decrypt, encrypt, randomToken, sha256 } = require("../crypto");
const { PendingLogin, ROLES, Session, User } = require("../models");
const totp = require("../totp");

// Sign-in, the signed-in person, and the provider's team (owner only).
const router = express.Router();

// 5 wrong passwords lock an email for 5 minutes.
const failures = new Map();
const LOCK_MS = 5 * 60 * 1000;
const locked = (email) => {
  const row = failures.get(email);
  return row && row.count >= 5 && Date.now() - row.at < LOCK_MS;
};
const failed = (email) => {
  const row = failures.get(email);
  failures.set(email, { count: row && Date.now() - row.at < LOCK_MS ? row.count + 1 : 1, at: Date.now() });
};

const view = (u) => ({
  id: String(u._id ?? u.id),
  name: u.name,
  email: u.email,
  role: u.role,
  disabled: Boolean(u.disabled),
  last_login_at: u.last_login_at ?? null,
  two_factor: { enabled: Boolean(u.totp_enc), required: needsTwoFactor(u) },
});

const signedIn = (user, twoFactor) => ({ user: view(user), permissions: permissionsOf(user.role), two_factor: twoFactor });

// ---- Two-step sign-in helpers ----

/** Checks an authenticator code or a recovery code; uses it up. Returns "code" | "recovery" | null. */
const useSecondFactor = async (user, given) => {
  const text = String(given ?? "").trim();
  if (/^\d{6}$/.test(text.replace(/\s/g, ""))) {
    const step = totp.verify(decrypt(user.totp_enc), text, { lastStep: user.totp_last_step });
    if (step === null) return null;
    // Atomic, so the same code can't be used twice at once.
    const claimed = await User.updateOne({ _id: user._id, totp_last_step: { $lt: step } }, { $set: { totp_last_step: step } });
    return claimed.modifiedCount ? "code" : null;
  }
  const hash = sha256(totp.normaliseRecovery(text));
  const used = await User.updateOne({ _id: user._id, recovery_hashes: hash }, { $pull: { recovery_hashes: hash } });
  return used.modifiedCount ? "recovery" : null;
};

const freshRecoveryCodes = async (user) => {
  const codes = totp.newRecoveryCodes();
  user.recovery_hashes = codes.map((c) => sha256(totp.normaliseRecovery(c)));
  await user.save();
  return codes;
};
const strong = (password) => typeof password === "string" && password.length >= 10;

// Every sign-in sets up the encrypted channel (src/channel.js); a page without it is out of date.
const CHANNEL_REQUIRED = { status: false, message: "Reload the page to sign in (it is out of date).", code: "CHANNEL_REQUIRED" };
const hasClientKey = (req) => Boolean(exchange(req.body?.client_key, "check"));

router.post("/auth/login", async (req, res) => {
  if (!hasClientKey(req)) return res.status(400).json(CHANNEL_REQUIRED);
  const email = String(req.body?.email ?? "").toLowerCase().trim();
  if (locked(email)) return res.status(429).json({ status: false, message: "Too many wrong passwords. Try again in 5 minutes." });
  const user = await User.findOne({ email });
  if (!user || user.disabled || !(await checkPassword(req.body?.password ?? "", user.password))) {
    failed(email);
    return res.status(400).json({ status: false, message: "Email or password is not correct." });
  }
  failures.delete(email);
  // Two-step sign-in on: the password earns a ticket, the code a session.
  if (user.totp_enc) {
    const ticket = randomToken();
    await PendingLogin.create({ hash: sha256(ticket), user: user._id, expires_at: new Date(Date.now() + 5 * 60 * 1000) });
    return res.json({ status: true, data: { two_factor: "code", ticket } });
  }
  user.last_login_at = new Date();
  await user.save();
  // A role that must use it but hasn't set it up gets a session that can only set it up.
  const setupRequired = needsTwoFactor(user);
  const channel = await startSession(req, res, user, { setupOnly: setupRequired });
  req.user = view(user);
  audit(req, "auth.login", { detail: { two_factor: setupRequired ? "setup required" : "not used" } });
  res.json({ status: true, channel, data: signedIn(user, { enabled: false, required: setupRequired, setup_required: setupRequired }) });
});

router.post("/auth/login/code", async (req, res) => {
  if (!hasClientKey(req)) return res.status(400).json(CHANNEL_REQUIRED);
  const pending = await PendingLogin.findOne({ hash: sha256(String(req.body?.ticket ?? "")), expires_at: { $gt: new Date() } });
  if (!pending) return res.status(400).json({ status: false, message: "That sign-in has expired. Enter your password again.", code: "TICKET_EXPIRED" });
  const user = await User.findById(pending.user);
  if (!user || user.disabled || !user.totp_enc) {
    await pending.deleteOne();
    return res.status(400).json({ status: false, message: "That sign-in has expired. Enter your password again.", code: "TICKET_EXPIRED" });
  }
  const how = await useSecondFactor(user, req.body?.code);
  if (!how) {
    pending.attempts += 1;
    failed(user.email);
    if (pending.attempts >= 5) {
      await pending.deleteOne();
      return res.status(400).json({ status: false, message: "Too many wrong codes. Enter your password again.", code: "TICKET_EXPIRED" });
    }
    await pending.save();
    return res.status(400).json({ status: false, message: "That code is not right. Use the current code from your authenticator app, or a recovery code." });
  }
  await pending.deleteOne();
  failures.delete(user.email);
  user.last_login_at = new Date();
  await user.save();
  const channel = await startSession(req, res, user);
  req.user = view(user);
  const left = ((await User.findById(user._id).lean()).recovery_hashes ?? []).length;
  audit(req, "auth.login", { detail: { two_factor: how, ...(how === "recovery" ? { recovery_codes_left: left } : {}) } });
  res.json({ status: true, channel, data: { ...signedIn(user, { enabled: true, required: needsTwoFactor(user), setup_required: false }), recovery_codes_left: left } });
});

router.post("/auth/logout", async (req, res) => {
  await endSession(req, res);
  res.json({ status: true });
});

router.use(requireUser);

router.get("/auth/me", async (req, res) => {
  const user = await User.findById(req.user.id).lean();
  res.json({ status: true, data: { user: view(user), permissions: permissionsOf(req.user.role), two_factor: { ...req.twoFactor, recovery_codes_left: (user.recovery_hashes ?? []).length } } });
});

// ---- Setting up two-step sign-in (your own account) ----

router.post("/auth/2fa/setup", async (req, res) => {
  const user = await User.findById(req.user.id);
  if (user.totp_enc) return res.status(409).json({ status: false, message: "Two-step sign-in is already on. Turn it off first, or ask an owner to reset it." });
  const secret = totp.newSecret();
  user.totp_pending_enc = encrypt(secret);
  await user.save();
  const url = totp.otpauthUrl({ secret, account: user.email, issuer: config.issuer });
  res.json({ status: true, data: { secret, otpauth_url: url, qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }) } });
});

router.post("/auth/2fa/enable", async (req, res) => {
  const user = await User.findById(req.user.id);
  if (user.totp_enc) return res.status(409).json({ status: false, message: "Two-step sign-in is already on." });
  if (!user.totp_pending_enc) return res.status(400).json({ status: false, message: "Start the setup first." });
  const step = totp.verify(decrypt(user.totp_pending_enc), req.body?.code);
  if (step === null) return res.status(400).json({ status: false, message: "That code is not right. Check the time on your phone and try the newest code." });
  user.totp_enc = user.totp_pending_enc;
  user.totp_pending_enc = null;
  user.totp_last_step = step;
  user.totp_enabled_at = new Date();
  const codes = await freshRecoveryCodes(user);
  // This session becomes a full one; every other sign-in of this person ends.
  await Session.updateOne({ _id: req.session._id }, { $set: { setup_only: false } });
  await Session.deleteMany({ user: user._id, _id: { $ne: req.session._id } });
  audit(req, "auth.2fa.enable");
  res.json({ status: true, message: "Two-step sign-in is on.", data: { recovery_codes: codes } });
});

router.post("/auth/2fa/recovery-codes", async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user.totp_enc) return res.status(400).json({ status: false, message: "Two-step sign-in is off." });
  if ((await useSecondFactor(user, req.body?.code)) !== "code") return res.status(400).json({ status: false, message: "Enter the current code from your authenticator app." });
  const codes = await freshRecoveryCodes(await User.findById(user._id));
  audit(req, "auth.2fa.recovery_codes");
  res.json({ status: true, data: { recovery_codes: codes } });
});

router.post("/auth/2fa/disable", async (req, res) => {
  const user = await User.findById(req.user.id);
  if (needsTwoFactor(user)) return res.status(400).json({ status: false, message: `Your role (${user.role}) must use two-step sign-in.` });
  if (!user.totp_enc) return res.status(400).json({ status: false, message: "Two-step sign-in is already off." });
  if (!(await checkPassword(req.body?.password ?? "", user.password))) return res.status(400).json({ status: false, message: "Password is not correct." });
  if (!(await useSecondFactor(user, req.body?.code))) return res.status(400).json({ status: false, message: "That code is not right." });
  await User.updateOne({ _id: user._id }, { $set: { totp_enc: null, totp_pending_enc: null, totp_last_step: -1, totp_enabled_at: null, recovery_hashes: [] } });
  audit(req, "auth.2fa.disable");
  res.json({ status: true, message: "Two-step sign-in is off." });
});

router.put("/auth/password", async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!(await checkPassword(req.body?.current ?? "", user.password))) return res.status(400).json({ status: false, message: "Current password is not correct." });
  if (!strong(req.body?.next)) return res.status(400).json({ status: false, message: "The new password needs 10+ characters." });
  user.password = await hashPassword(req.body.next);
  await user.save();
  // Every other sign-in ends.
  await Session.deleteMany({ user: user._id, hash: { $ne: require("../crypto").sha256(req.cookies.sa_sid) } });
  audit(req, "auth.password");
  res.json({ status: true, message: "Password changed." });
});

// ---- The team ----

router.get("/users", allow("users.manage"), async (req, res) => {
  const rows = await User.find().sort({ createdAt: 1 }).lean();
  res.json({ status: true, data: rows.map(view), roles: ROLES });
});

router.post("/users", allow("users.manage"), async (req, res) => {
  const { name, email, role, password } = req.body ?? {};
  if (!name || !email || !ROLES.includes(role) || !strong(password)) return res.status(400).json({ status: false, message: "Name, email, a role and a password of 10+ characters are required." });
  const user = await User.create({ name, email, role, password: await hashPassword(password) });
  audit(req, "user.create", { detail: { email: user.email, role } });
  res.status(201).json({ status: true, data: view(user) });
});

router.patch("/users/:id", allow("users.manage"), async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) return res.status(404).json({ status: false, message: "Not found." });
  const { name, role, disabled, password, reset_two_factor: resetTwoFactor } = req.body ?? {};
  const owners = await User.countDocuments({ role: "owner", disabled: false, _id: { $ne: user._id } });
  const losesOwner = user.role === "owner" && ((role && role !== "owner") || disabled === true);
  if (losesOwner && owners === 0) return res.status(400).json({ status: false, message: "Keep at least one active owner." });
  if (name) user.name = name;
  if (role) {
    if (!ROLES.includes(role)) return res.status(400).json({ status: false, message: "Unknown role." });
    user.role = role;
  }
  if (typeof disabled === "boolean") user.disabled = disabled;
  if (password !== undefined) {
    if (!strong(password)) return res.status(400).json({ status: false, message: "Passwords need 10+ characters." });
    user.password = await hashPassword(password);
  }
  // A lost phone: the owner clears it; the person sets it up again at their next sign-in.
  if (resetTwoFactor === true) Object.assign(user, { totp_enc: null, totp_pending_enc: null, totp_last_step: -1, totp_enabled_at: null, recovery_hashes: [] });
  await user.save();
  if (disabled === true || password !== undefined || resetTwoFactor === true) await Session.deleteMany({ user: user._id });
  audit(req, "user.update", { detail: { email: user.email, role: user.role, disabled: user.disabled, password: password !== undefined, two_factor_reset: resetTwoFactor === true } });
  res.json({ status: true, data: view(user) });
});

module.exports = router;
