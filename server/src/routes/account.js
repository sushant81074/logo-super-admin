const express = require("express");

const { allow, audit, checkPassword, endSession, hashPassword, permissionsOf, requireUser, startSession } = require("../auth");
const { ROLES, Session, User } = require("../models");

// Sign-in, the signed-in person, and the provider's team (owner only).
const router = express.Router();

// 5 wrong passwords lock an email for 15 minutes.
const failures = new Map();
const LOCK_MS = 15 * 60 * 1000;
const locked = (email) => {
  const row = failures.get(email);
  return row && row.count >= 5 && Date.now() - row.at < LOCK_MS;
};
const failed = (email) => {
  const row = failures.get(email);
  failures.set(email, { count: row && Date.now() - row.at < LOCK_MS ? row.count + 1 : 1, at: Date.now() });
};

const view = (u) => ({ id: String(u._id ?? u.id), name: u.name, email: u.email, role: u.role, disabled: Boolean(u.disabled), last_login_at: u.last_login_at ?? null });
const strong = (password) => typeof password === "string" && password.length >= 10;

router.post("/auth/login", async (req, res) => {
  const email = String(req.body?.email ?? "").toLowerCase().trim();
  if (locked(email)) return res.status(429).json({ status: false, message: "Too many wrong passwords. Try again in 15 minutes." });
  const user = await User.findOne({ email });
  if (!user || user.disabled || !(await checkPassword(req.body?.password ?? "", user.password))) {
    failed(email);
    return res.status(400).json({ status: false, message: "Email or password is not correct." });
  }
  failures.delete(email);
  user.last_login_at = new Date();
  await user.save();
  await startSession(req, res, user);
  req.user = view(user);
  audit(req, "auth.login");
  res.json({ status: true, data: { user: view(user), permissions: permissionsOf(user.role) } });
});

router.post("/auth/logout", async (req, res) => {
  await endSession(req, res);
  res.json({ status: true });
});

router.use(requireUser);

router.get("/auth/me", (req, res) => res.json({ status: true, data: { user: req.user, permissions: permissionsOf(req.user.role) } }));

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
  const { name, role, disabled, password } = req.body ?? {};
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
  await user.save();
  if (disabled === true || password !== undefined) await Session.deleteMany({ user: user._id });
  audit(req, "user.update", { detail: { email: user.email, role: user.role, disabled: user.disabled, password: password !== undefined } });
  res.json({ status: true, data: view(user) });
});

module.exports = router;
