const mongoose = require("mongoose");

const { Schema } = mongoose;

// ---- The provider's own people ----

const ROLES = ["owner", "admin", "finance", "support", "viewer"];

const User = mongoose.model(
  "User",
  new Schema(
    {
      name: { type: String, required: true },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      password: { type: String, required: true },
      role: { type: String, enum: ROLES, default: "viewer" },
      disabled: { type: Boolean, default: false },
      last_login_at: { type: Date, default: null },
      // Two-step sign-in (TOTP, see totp.js). Secrets are encrypted with MASTER_KEY;
      // recovery codes are stored as hashes and each works once.
      totp_enc: { type: String, default: null },
      totp_pending_enc: { type: String, default: null },
      totp_last_step: { type: Number, default: -1 },
      totp_enabled_at: { type: Date, default: null },
      recovery_hashes: { type: [String], default: [] },
    },
    { timestamps: true },
  ),
);

// A sign-in: the cookie holds a random token, only its hash is stored.
const Session = mongoose.model(
  "Session",
  new Schema(
    {
      hash: { type: String, required: true, unique: true },
      user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
      ip: String,
      user_agent: String,
      // Signed in with a password only, by someone whose role must use two-step
      // sign-in but has not set it up: this session may only set it up.
      setup_only: { type: Boolean, default: false },
      // The encrypted channel's key for this sign-in (src/channel.js), sealed under MASTER_KEY.
      channel_key: String,
      expires_at: { type: Date, required: true, index: { expires: 0 } },
    },
    { timestamps: true },
  ),
);

// Between the password and the code: a short-lived ticket (only its hash is stored).
const PendingLogin = mongoose.model(
  "PendingLogin",
  new Schema(
    {
      hash: { type: String, required: true, unique: true },
      user: { type: Schema.Types.ObjectId, ref: "User", required: true },
      attempts: { type: Number, default: 0 },
      expires_at: { type: Date, required: true, index: { expires: 0 } },
    },
    { timestamps: true },
  ),
);

// ---- Clients (each one a panel: its own backend, player site and admin panel) ----

// A multi-panel client serves several player sites from one backend and one admin panel (the
// panel's SITES env: key:domain:Name). A site key as the panel tags its players with, and a
// bare host name (no scheme, port or path).
const SITE_KEY = /^[a-z0-9-]{2,30}$/;
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const siteSchema = new Schema(
  {
    key: { type: String, required: true, match: SITE_KEY },
    name: { type: String, required: true, maxlength: 60 },
    domain: { type: String, required: true, lowercase: true, trim: true, match: HOSTNAME },
  },
  { _id: false },
);

const Client = mongoose.model(
  "Client",
  new Schema(
    {
      // The panel's PLATFORM_CLIENT_CODE.
      code: { type: String, required: true, unique: true, lowercase: true, trim: true },
      name: { type: String, required: true },
      // white_label: we host and run it and take a share; sold: the client
      // bought the panel (we may still host / maintain it for a fee).
      model: { type: String, enum: ["white_label", "sold"], default: "white_label" },
      // Which product the client runs: the games panel (updated-backend) or the matka
      // panel (delhi-matka). Both speak the same platform contract; the admin panel
      // opened from here and the game switches differ.
      product: { type: String, enum: ["games", "matka"], default: "games" },
      // Where this server reaches the panel's API (an origin, no path).
      api_url: { type: String, required: true },
      // The API's path on that origin: /api/v1 normally; another path when the panel is
      // served under one (e.g. /matka-api/v1 when several panels share one host).
      api_base: { type: String, default: "/api/v1" },
      domains: { player: { type: String, default: "" }, admin: { type: String, default: "" } },
      // Its player sites when it is a multi-panel client (empty for a single-site one).
      sites: { type: [siteSchema], default: [] },
      // The panel's PLATFORM_KEY, encrypted with MASTER_KEY.
      key_enc: { type: String, required: true },
      key_rotated_at: { type: Date, default: null },
      contact: { name: { type: String, default: "" }, email: { type: String, default: "" }, phone: { type: String, default: "" } },
      // The paper side: when we gave them the panel, when it went live, from when we bill.
      contract: {
        stage: { type: String, enum: ["onboarding", "live", "paused", "ended"], default: "onboarding" },
        provided_on: { type: String, default: null }, // "YYYY-MM-DD": the panel handed over
        live_on: { type: String, default: null }, // first day open to players
        billing_from: { type: String, default: null }, // first day we bill (default: live_on, else provided_on)
        ends_on: { type: String, default: null }, // last day billed (contract end), null = open-ended
        reference: { type: String, default: "" }, // agreement number / link
        manager: { type: String, default: "" }, // our person for this client
        sale_price: { type: Number, default: 0, min: 0 }, // sold panels: the price agreed
        setup_fee: { type: Number, default: 0, min: 0 },
      },
      plan: {
        currency: { type: String, default: "INR" },
        // How often they are invoiced: every Monday for the week before, or on the 1st for the month before.
        cycle: { type: String, enum: ["weekly", "monthly"], default: "weekly" },
        // Kept for clients made before dated deals (Term): their deal until one is added.
        // Revenue share (white label): this percent of the month's GGR or NGR (never below 0).
        share_basis: { type: String, enum: ["ggr", "ngr"], default: "ggr" },
        share_percent: { type: Number, default: 0, min: 0, max: 100 },
        // A fixed fee every month (white label platform fee, or a sold panel's hosting / maintenance).
        monthly_fee: { type: Number, default: 0, min: 0 },
        // The least we invoice for a month (0 = none).
        minimum: { type: Number, default: 0, min: 0 },
        due_days: { type: Number, default: 7, min: 0 },
        grace_days: { type: Number, default: 3, min: 0 },
        // What happens when an invoice is still unpaid after due + grace.
        overdue_action: { type: String, enum: ["none", "admin_locked", "suspended"], default: "admin_locked" },
      },
      notes: { type: String, default: "" },
      tags: { type: [String], default: [] },
      archived: { type: Boolean, default: false },
      // Its client id ("tenant") on the central sportsbook, when it has sports.
      sports_tenant: { type: String, default: null },
      // The provider's copy of the panel's players (players.js): where the last read got to.
      player_sync: {
        since: { type: Date, default: null },
        after: { type: String, default: null },
        // false while a read stopped part way (resumed exactly from since/after).
        caught_up: { type: Boolean, default: true },
        at: { type: Date, default: null },
        ok_at: { type: Date, default: null },
        error: { type: String, default: "" },
        // The blocklist version (hash) the panel last accepted.
        blocklist_hash: { type: String, default: "" },
        blocklist_error: { type: String, default: "" },
      },
      // Set while the panel is locked for an unpaid invoice (lifted when it is paid).
      billing_lock: { type: new Schema({ level: String, invoice: Schema.Types.ObjectId, at: Date }, { _id: false }), default: null },
      // The latest we heard from the panel.
      status: {
        reachable: { type: Boolean, default: null },
        level: { type: String, default: "unknown" },
        message: { type: String, default: "" },
        version: { type: String, default: "" },
        players: { type: Number, default: null },
        latency_ms: { type: Number, default: null },
        error: { type: String, default: "" },
        checked_at: { type: Date, default: null },
        // Unreachable since (cleared when it answers), its database, and its recent traffic.
        down_since: { type: Date, default: null },
        db: { type: Boolean, default: null },
        traffic_15m: { type: Schema.Types.Mixed, default: null },
      },
    },
    { timestamps: true },
  ),
);

// ---- Billing ----

// A client's deal from a day on: our share of their GGR/NGR (theirs is the rest), a fixed
// fee and a minimum. The deal on a day is the latest one that started on or before it;
// a change of deal mid-period splits that period's invoice at the change.
const termSchema = new Schema(
  {
    client: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    effective_from: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    our_share: { type: Number, required: true, min: 0, max: 100 },
    basis: { type: String, enum: ["ggr", "ngr"], default: "ggr" },
    // A fixed fee and a least charge, each per week or per month (pro rata for part periods).
    fee: { type: Number, default: 0, min: 0 },
    minimum: { type: Number, default: 0, min: 0 },
    per: { type: String, enum: ["week", "month"], default: "week" },
    note: { type: String, default: "" },
    by: { type: String, default: "" },
  },
  { timestamps: true },
);
termSchema.index({ client: 1, effective_from: 1 }, { unique: true });
const Term = mongoose.model("Term", termSchema);

// The provider's own settings (one document per key, e.g. "billing").
const Setting = mongoose.model("Setting", new Schema({ _id: String, value: { type: Schema.Types.Mixed, default: {} }, by: String }, { timestamps: true }));

// Each billing run (the Monday one, the 1st-of-month one, or one made by hand).
const BillingRun = mongoose.model(
  "BillingRun",
  new Schema(
    {
      kind: { type: String, enum: ["weekly", "monthly", "manual"], required: true },
      from: String,
      to: String,
      auto: { type: Boolean, default: false },
      issued: { type: Boolean, default: false },
      created: { type: Number, default: 0 },
      skipped: { type: [Schema.Types.Mixed], default: [] },
      failed: { type: [Schema.Types.Mixed], default: [] },
      by: { type: String, default: "" },
    },
    { timestamps: true },
  ).index({ createdAt: -1 }),
);

const invoiceSchema = new Schema(
    {
      number: { type: String, required: true, unique: true },
      client: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
      // "YYYY-MM" for monthly invoices; null for the others.
      month: { type: String, default: null },
      // weekly / monthly (the days in `period`), or one_off.
      cycle: { type: String, enum: ["weekly", "monthly", "period", "one_off"], default: "one_off" },
      period: { from: { type: String, default: null }, to: { type: String, default: null } },
      // The split: their earnings, our share and theirs, per stretch of the period with one deal.
      shares: { type: Schema.Types.Mixed, default: null },
      lines: [{ _id: false, label: String, amount: Number }],
      // The client's month as reported by its panel when the invoice was made.
      basis: { type: Schema.Types.Mixed, default: null },
      total: { type: Number, required: true },
      currency: { type: String, default: "INR" },
      status: { type: String, enum: ["draft", "issued", "paid", "void"], default: "draft", index: true },
      issued_at: Date,
      due_at: Date,
      paid_at: Date,
      paid_amount: { type: Number, default: 0 },
      note: { type: String, default: "" },
      created_by: { type: String, default: "" },
    },
    { timestamps: true },
);
invoiceSchema.index({ client: 1, month: 1 });
invoiceSchema.index({ client: 1, "period.from": 1 });
const Invoice = mongoose.model("Invoice", invoiceSchema);

const Payment = mongoose.model(
  "Payment",
  new Schema(
    {
      client: { type: Schema.Types.ObjectId, ref: "Client", required: true, index: true },
      invoice: { type: Schema.Types.ObjectId, ref: "Invoice", default: null },
      amount: { type: Number, required: true, min: 0.01 },
      method: { type: String, default: "bank" },
      reference: { type: String, default: "" },
      received_at: { type: Date, default: Date.now },
      note: { type: String, default: "" },
      by: { type: String, default: "" },
    },
    { timestamps: true },
  ),
);

const Counter = mongoose.model("Counter", new Schema({ _id: String, seq: { type: Number, default: 0 } }));

/** The next number in a named sequence. */
const nextSeq = async (name) => (await Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, new: true })).seq;

// ---- Everything the provider's people do ----

const auditSchema = new Schema(
    {
      actor: { type: String, default: "" },
      action: { type: String, required: true },
      client: { type: Schema.Types.ObjectId, ref: "Client", default: null, index: true },
      detail: { type: Schema.Types.Mixed, default: {} },
      ip: String,
    },
    { timestamps: true },
);
auditSchema.index({ createdAt: -1 });
const Audit = mongoose.model("Audit", auditSchema);

// ---- Alerts: something about a client's panel that someone should look at ----
// One open alert per (client, kind); it closes by itself when the condition clears.

const alertSchema = new Schema(
  {
    client: { type: Schema.Types.ObjectId, ref: "Client", default: null, index: true },
    kind: { type: String, required: true },
    severity: { type: String, enum: ["warning", "critical"], default: "warning" },
    title: { type: String, required: true },
    detail: { type: String, default: "" },
    data: { type: Schema.Types.Mixed, default: {} },
    open: { type: Boolean, default: true, index: true },
    opened_at: { type: Date, default: Date.now },
    last_seen_at: { type: Date, default: Date.now },
    resolved_at: { type: Date, default: null },
    notified_at: { type: Date, default: null },
    acked_by: { type: String, default: "" },
    acked_at: { type: Date, default: null },
  },
  { timestamps: true },
);
alertSchema.index({ client: 1, kind: 1 }, { unique: true, partialFilterExpression: { open: true } });
alertSchema.index({ opened_at: -1 });
const Alert = mongoose.model("Alert", alertSchema);

// ---- Players: the provider's own copy of every client's players (players.js) ----
// Kept whatever happens to the panel: locked, suspended, archived or gone.

const playerSchema = new Schema(
  {
    client: { type: Schema.Types.ObjectId, ref: "Client", required: true },
    product: { type: String, default: "games" },
    // The player's id on its panel.
    panel_id: { type: String, required: true },
    name: { type: String, default: null },
    mobile: { type: String, default: null },
    dial_code: { type: String, default: null },
    email: { type: String, default: null },
    username: { type: String, default: null },
    referral_code: { type: String, default: null },
    referred_by: { type: String, default: null },
    // The player site they joined on (a multi-panel client's site key), else null.
    site: { type: String, default: null },
    balance: { type: Number, default: 0 },
    bonus_balance: { type: Number, default: 0 },
    status: { type: String, default: "active" },
    ban: { type: Schema.Types.Mixed, default: null },
    verified: { type: Boolean, default: false },
    kyc: { type: Schema.Types.Mixed, default: null },
    extra: { type: Schema.Types.Mixed, default: null },
    // Times on the panel.
    joined_at: { type: Date, default: null },
    changed_at: { type: Date, default: null },
    last_login_at: { type: Date, default: null },
    // When we last copied it.
    synced_at: { type: Date, default: null },
  },
  { timestamps: true },
);
playerSchema.index({ client: 1, panel_id: 1 }, { unique: true });
playerSchema.index({ mobile: 1 });
playerSchema.index({ email: 1 });
playerSchema.index({ client: 1, status: 1, joined_at: -1 });
playerSchema.index({ client: 1, site: 1, joined_at: -1 });
playerSchema.index({ joined_at: -1 });
const Player = mongoose.model("Player", playerSchema);

// Phones and emails no client's panel may serve (pushed to every panel as its blocklist).
const GlobalBan = mongoose.model(
  "GlobalBan",
  new Schema(
    {
      kind: { type: String, enum: ["mobile", "email"], required: true },
      value: { type: String, required: true },
      reason: { type: String, default: "" },
      by: { type: String, default: "" },
    },
    { timestamps: true },
  ).index({ kind: 1, value: 1 }, { unique: true }),
);

module.exports = { SITE_KEY, HOSTNAME, User, Session, PendingLogin, Client, Term, Setting, BillingRun, Invoice, Payment, Counter, Audit, Alert, Player, GlobalBan, nextSeq, ROLES };
