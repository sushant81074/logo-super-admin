const config = require("./config");
const { Setting, Term } = require("./models");

// Deals (Term): what a client pays us, from a day on. Days are "YYYY-MM-DD" in the
// clients' timezone (config.timezone), the same days their panels report in.

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

// ---- Days ----

/** The day `date` falls on in the clients' timezone. */
const dayIn = (date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
/** The hour (0-23) `date` falls in, in the clients' timezone. */
const hourIn = (date = new Date()) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: config.timezone, hour: "2-digit", hour12: false }).format(date)) % 24;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** 0 = Sunday … 6 = Saturday. */
const weekdayOf = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Days from `from` to `to`, both counted. */
const daysIn = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
const monthDays = (day) => {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const monthRange = (month) => ({ from: `${month}-01`, to: `${month}-${String(monthDays(`${month}-01`)).padStart(2, "0")}` });
const minDay = (a, b) => (a <= b ? a : b);
const maxDay = (a, b) => (a >= b ? a : b);
/** "1 Dec – 7 Dec 2026". */
const label = (from, to) => {
  const f = (d, year) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  return from === to ? f(to, true) : `${f(from, from.slice(0, 4) !== to.slice(0, 4))} – ${f(to, true)}`;
};

// ---- Settings ----

const BILLING_DEFAULTS = {
  // The standard split: our share of a client's GGR/NGR (theirs is the rest), and the
  // quick picks offered when a deal is made.
  standard_our_share: 70,
  share_presets: [70, 65],
  basis: "ggr",
  // New clients are invoiced weekly (or monthly).
  cycle: "weekly",
  // The weekly run: on this day (1 = Monday), at or after this hour, for the 7 days before.
  // Monthly clients are invoiced on the 1st at the same hour.
  weekday: 1,
  run_hour: 6,
  auto_generate: true,
  // Off: the run makes drafts to check and issue. On: they are issued at once.
  auto_issue: false,
  due_days: 7,
  grace_days: 3,
  overdue_action: "admin_locked",
  currency: "INR",
  // On every invoice.
  company: { name: "", address: "", email: "", phone: "", tax_id: "" },
  payment_details: "",
  invoice_note: "",
};

const billingSettings = async () => {
  const doc = await Setting.findById("billing").lean();
  const value = doc?.value ?? {};
  return { ...BILLING_DEFAULTS, ...value, company: { ...BILLING_DEFAULTS.company, ...(value.company ?? {}) }, updated_at: doc?.updatedAt ?? null, updated_by: doc?.by ?? "" };
};

const clampPct = (v) => Math.min(100, Math.max(0, round2(v)));

/** Checks and saves a change to the billing settings; returns them, or `{ error }`. */
const saveBillingSettings = async (body, by) => {
  const now = await billingSettings();
  const next = { ...now };
  const num = (key, min, max) => {
    if (body[key] === undefined) return null;
    const v = Number(body[key]);
    if (!Number.isFinite(v) || v < min || v > max) return `${key} must be between ${min} and ${max}.`;
    next[key] = v;
    return null;
  };
  const problems = [num("standard_our_share", 0, 100), num("weekday", 0, 6), num("run_hour", 0, 23), num("due_days", 0, 365), num("grace_days", 0, 365)].filter(Boolean);
  if (body.share_presets !== undefined) {
    const list = (Array.isArray(body.share_presets) ? body.share_presets : []).map(Number).filter((v) => Number.isFinite(v) && v >= 0 && v <= 100);
    next.share_presets = [...new Set(list.map(clampPct))].slice(0, 6);
  }
  if (body.basis !== undefined) (["ggr", "ngr"].includes(body.basis) ? (next.basis = body.basis) : problems.push("basis must be ggr or ngr."));
  if (body.cycle !== undefined) (["weekly", "monthly"].includes(body.cycle) ? (next.cycle = body.cycle) : problems.push("cycle must be weekly or monthly."));
  if (body.overdue_action !== undefined) (["none", "admin_locked", "suspended"].includes(body.overdue_action) ? (next.overdue_action = body.overdue_action) : problems.push("overdue_action is not one of none, admin_locked, suspended."));
  for (const key of ["auto_generate", "auto_issue"]) if (body[key] !== undefined) next[key] = body[key] === true;
  if (body.currency !== undefined) next.currency = String(body.currency).toUpperCase().slice(0, 3) || "INR";
  for (const key of ["payment_details", "invoice_note"]) if (body[key] !== undefined) next[key] = String(body[key]).slice(0, 1000);
  if (body.company && typeof body.company === "object") for (const key of Object.keys(BILLING_DEFAULTS.company)) if (body.company[key] !== undefined) next.company[key] = String(body.company[key]).slice(0, 300);
  if (problems.length) return { error: problems.join(" ") };
  const { updated_at, updated_by, ...value } = next;
  await Setting.updateOne({ _id: "billing" }, { $set: { value, by } }, { upsert: true });
  return { settings: await billingSettings() };
};

// ---- Deals ----

/** A client made before dated deals: its plan is its deal, from the start. */
const legacyTerm = (client) => {
  const plan = client.plan ?? {};
  return { legacy: true, effective_from: "1970-01-01", our_share: client.model === "white_label" ? Number(plan.share_percent) || 0 : 0, basis: plan.share_basis === "ngr" ? "ngr" : "ggr", fee: Number(plan.monthly_fee) || 0, minimum: Number(plan.minimum) || 0, per: "month", note: "From the client's plan" };
};

const termView = (t) => ({ id: t._id ? String(t._id) : null, legacy: Boolean(t.legacy), effective_from: t.effective_from, our_share: t.our_share, their_share: round2(100 - t.our_share), basis: t.basis, fee: t.fee, minimum: t.minimum, per: t.per, note: t.note ?? "", by: t.by ?? "", created_at: t.createdAt ?? null });

/** A client's deals, oldest first (its plan as the one deal when none were made). */
const termsOf = async (client) => {
  const rows = await Term.find({ client: client._id }).sort({ effective_from: 1 }).lean();
  return rows.length ? rows : [legacyTerm(client)];
};

/** Every client's deals at once: Map(client id → deals). */
const termsByClient = async (clients) => {
  const rows = await Term.find({ client: { $in: clients.map((c) => c._id) } }).sort({ effective_from: 1 }).lean();
  const map = new Map(clients.map((c) => [String(c._id), []]));
  for (const row of rows) map.get(String(row.client))?.push(row);
  for (const c of clients) if (!map.get(String(c._id)).length) map.set(String(c._id), [legacyTerm(c)]);
  return map;
};

/** The deal on `day` (null before the first one). */
const termOn = (terms, day) => terms.filter((t) => t.effective_from <= day).at(-1) ?? null;

/** `from`–`to` cut where the deal changes: [{ from, to, term }] (term null before the first deal). */
const segments = (terms, from, to) => {
  const cuts = terms.map((t) => t.effective_from).filter((d) => d > from && d <= to);
  const starts = [from, ...cuts];
  return starts.map((start, i) => ({ from: start, to: i + 1 < starts.length ? addDays(starts[i + 1], -1) : to, term: termOn(terms, start) }));
};

/** An amount agreed per week or month, for the days `from`–`to` (exact for a whole week or month). */
const proRate = (amount, per, from, to) => {
  if (!(amount > 0)) return 0;
  if (per === "week") return round2((amount * daysIn(from, to)) / 7);
  let total = 0;
  for (let start = from; start <= to; ) {
    const end = minDay(to, `${start.slice(0, 7)}-${String(monthDays(start)).padStart(2, "0")}`);
    total += (amount * daysIn(start, end)) / monthDays(start);
    start = addDays(end, 1);
  }
  return round2(total);
};

/** The days a client is billed for: from its billing start to its contract end. */
const billingWindow = (client) => {
  const c = client.contract ?? {};
  return { from: c.billing_from || c.live_on || c.provided_on || null, to: c.ends_on || null };
};

/** Checks a deal sent by a person: `{ term }` or `{ error }` (defaults from the settings). */
const checkTerm = (body, settings, { needDate = true } = {}) => {
  const b = body ?? {};
  const out = {};
  if (needDate || b.effective_from !== undefined) {
    if (!DAY.test(String(b.effective_from ?? ""))) return { error: "Give the day this deal starts (YYYY-MM-DD)." };
    out.effective_from = String(b.effective_from);
  }
  const share = b.our_share === undefined || b.our_share === "" ? settings.standard_our_share : Number(b.our_share);
  if (!Number.isFinite(share) || share < 0 || share > 100) return { error: "Our share must be 0–100%." };
  out.our_share = clampPct(share);
  out.basis = b.basis === undefined ? settings.basis : b.basis;
  if (!["ggr", "ngr"].includes(out.basis)) return { error: "Share of GGR or NGR." };
  for (const key of ["fee", "minimum"]) {
    const v = b[key] === undefined || b[key] === "" ? 0 : Number(b[key]);
    if (!Number.isFinite(v) || v < 0) return { error: `${key === "fee" ? "Fixed fee" : "Minimum"} can't be negative.` };
    out[key] = round2(v);
  }
  out.per = b.per === "month" ? "month" : "week";
  out.note = String(b.note ?? "").slice(0, 300);
  return { term: out };
};

// Bumped whenever a deal or plan changes, so cached reports are worked out again.
let version = 0;
const touch = () => { version += 1; };
const changes = () => version;

module.exports = { touch, changes, DAY, round2, dayIn, hourIn, addDays, weekdayOf, daysIn, monthDays, monthRange, minDay, maxDay, label, BILLING_DEFAULTS, billingSettings, saveBillingSettings, legacyTerm, termView, termsOf, termsByClient, termOn, segments, proRate, billingWindow, checkTerm };
